// A request's body for CodeStorage's LiveWorker, read with a cap. A Worker has 128 MB, and the platform's limit is on
// the bytes that arrive, not on what they gunzip to: a few kilobytes of gzip can stand for gigabytes. So the body is
// read part by part, gunzipped as it streams, and refused as soon as it passes `max`, gunzipped or not. Nothing past
// `max` is ever held, and nothing is set aside before its bytes arrive.
//
// The gunzip is fflate's, fed 1 KB of gzip at a time. Not the runtime's DecompressionStream: workerd inflates each part
// it is given all at once, before a reader sees any of it, and the platform hands most bodies to the app as one 1 MB
// part (a gigabyte of zeros, in one go). 1 KB of gzip gunzips to at most about 1 MB (deflate's best is about 1032 to
// 1), so the cap is checked at least once a megabyte.
//
// Gzip that gunzips to nothing costs CPU instead. fflate holds a gzip header until it is whole, joining and rescanning
// it on every kilobyte, so a header that never ends costs time with the square of its length (12 MB of one: 76 s) and
// never reaches the cap. So the gunzip may take at most 128 KB without giving a byte back (valid gzip's longest such
// stretch is a stored block, at most 64 KB), and a body is one gzip member: one header, not a header per member, each
// just under the limit. And gzip must end with the length its trailer gives, so a body that stops short is refused,
// not read as empty.
import { Gunzip } from "fflate";

/**
 * The most a push may bring: past GIT_PUSH_SMALL, only in the isolate's one place for a large push (gate.ts), so one
 * such body is held at a time. Not the platform's 100 MB: a push's body is held whole while its pack is indexed and
 * stored (once: nothing copies it, and a blob past OBJECT_MAX is never held whole either, src/pack.ts), and twice over
 * for a moment as its parts are joined. In node, a push of one random 11 MB file held 35 MB at most when its pack was
 * copied as it was stored; now it holds 23 MB, and one of 23 MB holds 24 MB (each counted live after a GC). So a 24 MB
 * push holds about what a 12 MB one did. Real histories need it: assistant-ui's has a 17.4 MB GIF, a 16.6 MB push alone.
 *
 * The app declares a little more for git, `appos.openWeb.maxBody` in apps/codestorage/manifest.json (the platform lets
 * a push through up to it; tests/unit/codestorage-body.test.ts checks them): so a push past this one is refused here,
 * in git's words, before the platform cuts it off (at a file's address it answers that with its 401).
 */
export const GIT_PUSH_MAX = 24 * 1024 * 1024;

/**
 * What a push may bring without that place: the pack of most pushes, and of a history pushed in parts; a few of them
 * at once are what the isolate's 128 MB holds.
 */
export const GIT_PUSH_SMALL = 12 * 1024 * 1024;

/** How much gzip goes to the gunzip at a time. */
const GZIP_STEP = 1024;

/** The most gzip the gunzip may take without giving a byte back. */
const GZIP_IDLE_MAX = 128 * 1024;

/**
 * The body passed its cap, or its gzip ran past GZIP_IDLE_MAX without gunzipping to anything. `head` is what came of
 * it first (up to 64 KB, as sent), for a refusal in git's words.
 */
export class BodyTooLarge extends Error {
  // Plain fields, not parameter properties, so node can import this file as it is (it strips types, nothing more).
  readonly max: number;
  head = new Uint8Array();
  constructor(max: number, message = `Request bodies here are at most ${max} bytes.`) {
    super(message);
    this.max = max;
  }
}

/** The body says gzip and isn't, stops short, or is more than one gzip member. */
export class BadGzip extends Error {}

/**
 * The body came too slowly: past its deadline in all, slower than its rate, or too long without a byte. `head` is what
 * came of it first (up to 64 KB, as sent); `smaller`: a smaller body is what would fit (it was past the deadline a
 * place set, Past.withinMs, or slower than its rate).
 */
export class BodyTooSlow extends Error {
  readonly head: Uint8Array;
  readonly smaller: boolean;
  constructor(message: string, head: Uint8Array, smaller = false) {
    super(message);
    this.head = head;
    this.smaller = smaller;
  }
}

/**
 * How long a body may take to arrive in all, and how long it may go without a byte. `late`: what's said past `totalMs`.
 * `minRate`: past its first `graceMs`, it must have come at that many bytes a second on average (each byte that comes
 * puts its deadline 1/minRate s later), so one trickled in is cut off soon, however steadily it comes. `onWait`: told,
 * as each part is waited for, the most that wait may last (the next part, the end, or the body cut off by then), so
 * what's held for the body can end when the body would at the latest.
 */
export interface Deadline {
  totalMs: number;
  idleMs: number;
  late?: string;
  minRate?: number;
  graceMs?: number;
  onWait?: (ms: number) => void;
}

/** `rate` bytes a second, as said. */
export const perSecond = (rate: number) => (rate >= 1024 * 1024 ? `${+(rate / (1024 * 1024)).toFixed(1)} MB/s` : `${+(rate / 1024).toFixed(1)} KB/s`);

/**
 * Past `at` bytes (gunzipped), a body is read on only if `take()` says it has a place for it, and then (`withinMs`)
 * the rest must come within that long, so a slow sender holds the place briefly.
 */
export interface Past {
  at: number;
  take(): boolean;
  withinMs?: number;
}

/** The body passed what may be read without a place (Past), and there was none. `head` as BodyTooLarge's. */
export class NoPlaceForBody extends Error {
  head = new Uint8Array();
}

/** What the body's first 64 KB are kept for: a refusal in git's words needs a push's commands. */
const HEAD_KEPT = 64 * 1024;

/**
 * `reader`'s next part, unless the body is past `deadline` (it started at `start`, and `came` bytes of it have): then
 * it's cancelled, and BodyTooSlow (with `head`).
 */
async function nextPart(reader: ReadableStreamDefaultReader<Uint8Array>, start: number, deadline: Deadline | undefined, head: () => Uint8Array, came = 0) {
  if (!deadline) return reader.read();
  const total = start + deadline.totalMs;
  const rated = deadline.minRate ? start + (deadline.graceMs ?? 0) + (came * 1000) / deadline.minRate : Infinity;
  const slower = rated < total;
  const left = Math.min(total, rated) - Date.now();
  // Which deadline the timer is for, known as it's set: a timer may fire a millisecond before Date.now() says it's due.
  const past = left <= deadline.idleMs;
  const wait = Math.max(0, past ? left : deadline.idleMs);
  deadline.onWait?.(wait);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((r) => (timer = setTimeout(() => r("late"), wait)));
  try {
    const got = await Promise.race([reader.read(), late]);
    if (got !== "late") return got;
  } finally {
    clearTimeout(timer);
  }
  await reader.cancel("too slow").catch(() => {});
  const why = !past
    ? `went ${deadline.idleMs / 1000} s without a byte`
    : slower
      ? `came slower than ${perSecond(deadline.minRate!)}`
      : (deadline.late ?? `took more than ${deadline.totalMs / 1000} s to arrive`);
  throw new BodyTooSlow(`This request's body ${why}.`, head(), past && (slower || deadline.late !== undefined));
}

/**
 * The start of a body as it came (not gunzipped), up to where `enough` says it has what it needs or `max` bytes, or
 * what came by `deadline`; the rest is left unread. For an answer that needs only the start (a push's commands, before
 * its pack).
 */
export async function readHead(request: Request, max: number, enough: (head: Uint8Array) => boolean, deadline?: Deadline): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const reader = request.body.getReader();
  let head = new Uint8Array();
  const start = Date.now();
  try {
    while (head.byteLength < max && !enough(head)) {
      const got = await nextPart(reader, start, deadline, () => head).catch((e: unknown) => {
        if (e instanceof BodyTooSlow) return { done: true as const, value: undefined };
        throw e;
      });
      const { done, value } = got;
      if (done) break;
      const more = new Uint8Array(Math.min(max, head.byteLength + value.byteLength));
      more.set(head);
      more.set(value.subarray(0, more.byteLength - head.byteLength), head.byteLength);
      head = more;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  return head;
}

/**
 * The body's bytes (gunzipped when it says `Content-Encoding: gzip`), at most `max` of them; BodyTooLarge past that,
 * BadGzip for gzip it can't take, BodyTooSlow if it comes slower than `deadline`, NoPlaceForBody past `past.at` without
 * a place. A declared length past `max` is refused before any of it is read. Otherwise the parts are kept as they come
 * (a slow sender holds only what it has sent) and joined at the end.
 */
export async function readBody(request: Request, max: number, deadline?: Deadline, past?: Past): Promise<Uint8Array> {
  if (!request.body) return new Uint8Array();
  const gzip = (request.headers.get("content-encoding") ?? "").trim().toLowerCase() === "gzip";
  if (!gzip && Number(request.headers.get("content-length")) > max) {
    await request.body.cancel().catch(() => {});
    throw new BodyTooLarge(max);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  let over = false;
  /** Past `past.at`: whether it has a place, or had none (and is over). */
  let placed = false;
  let noPlace = false;
  const start = Date.now();
  /** `deadline`, made sooner once a place is taken (`past.withinMs`): the rest must come within it. */
  const due = deadline && { ...deadline };
  let tightened = false;
  const tighten = () => {
    tightened = true;
    if (!due || !past?.withinMs) return;
    const by = Date.now() - start + past.withinMs;
    if (by >= due.totalMs) return;
    due.totalMs = by;
    due.late = `took more than ${past.withinMs / 1000} s to arrive past ${Math.round(past.at / (1024 * 1024))} MB`;
  };
  /** Gzip fed since the gunzip last gave a byte back. */
  let idle = 0;
  const keep = (part: Uint8Array) => {
    if (part.byteLength) idle = 0;
    if (over || size + part.byteLength > max) over = true;
    else if (past && !placed && size + part.byteLength > past.at && !(placed = past.take())) over = noPlace = true;
    else if (part.byteLength) {
      if (placed && !tightened) tighten();
      parts.push(part);
      size += part.byteLength;
    }
  };
  const gunzip = gzip ? new Gunzip(keep) : undefined;
  if (gunzip) {
    gunzip.onmember = () => {
      throw new BadGzip("The body is more than one gzip member; send one.");
    };
  }
  const reader = request.body.getReader();
  /** The body's start as sent, for a refusal (BodyTooSlow). */
  let head = new Uint8Array();
  const headOf = () => head;
  let fed = 0;
  /** The last 4 bytes of gzip: its trailer's length of what it gunzips to. */
  const tail = new Uint8Array(4);
  /** Gunzips `bytes` a step at a time, stopping at the step that passes `max` or GZIP_IDLE_MAX. */
  const gunzipped = (bytes: Uint8Array, final = false) => {
    const n = bytes.byteLength;
    fed += n;
    if (n >= 4) tail.set(bytes.subarray(n - 4));
    else if (n) {
      tail.copyWithin(0, n);
      tail.set(bytes, 4 - n);
    }
    try {
      for (let at = 0; at < bytes.byteLength && !over; at += GZIP_STEP) {
        const step = bytes.subarray(at, at + GZIP_STEP);
        idle += step.byteLength;
        gunzip!.push(step);
        if (idle > GZIP_IDLE_MAX) throw new BodyTooLarge(max, `The body's gzip ran past ${GZIP_IDLE_MAX} bytes without gunzipping to anything.`);
      }
      if (final && !over) gunzip!.push(new Uint8Array(), true);
    } catch (e) {
      if (e instanceof BodyTooLarge || e instanceof BadGzip) throw e;
      // fflate's own words: "invalid gzip data", "unexpected EOF".
      throw new BadGzip(`The body isn't valid gzip: ${e instanceof Error ? e.message : String(e)}.`);
    }
    // fflate takes gzip that stops at a block's end, or inside its header, as finished.
    if (final && !over && fed && new DataView(tail.buffer).getUint32(0, true) !== size) {
      throw new BadGzip("The body isn't valid gzip: it stops short, or its trailer doesn't match what it holds.");
    }
  };
  /** Bytes that came, as sent: what a rate is of. */
  let came = 0;
  try {
    for (;;) {
      const { done, value } = await nextPart(reader, start, due, headOf, came);
      if (done) {
        if (gunzip) gunzipped(new Uint8Array(), true);
        break;
      }
      came += value.byteLength;
      if (head.byteLength < HEAD_KEPT) {
        const more = new Uint8Array(Math.min(HEAD_KEPT, head.byteLength + value.byteLength));
        more.set(head);
        more.set(value.subarray(0, more.byteLength - head.byteLength), head.byteLength);
        head = more;
      }
      if (gunzip) gunzipped(value);
      else keep(value);
      if (over) break;
    }
  } catch (e) {
    await reader.cancel().catch(() => {});
    if (e instanceof BodyTooLarge) e.head = head;
    throw e;
  }
  if (over) {
    await reader.cancel().catch(() => {});
    const e = noPlace ? new NoPlaceForBody(`Request bodies past ${past!.at} bytes need a place here, and none is free: try again in a moment.`) : new BodyTooLarge(max);
    e.head = head;
    throw e;
  }
  if (parts.length === 1) return parts[0]!;
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out;
}
