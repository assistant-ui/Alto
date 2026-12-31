// How long the shell takes, every time and not only when it is slow (the perf reports have the slow spots): page loads,
// presses, keys, scrolls and opens, counted in the page by what was timed, where in the shell, and how long,
// in steps 9% apart (stepOf), so any number of pages add up to percentiles. No single event is sent.
//
// Every word on the wire is one of the lists here: what was timed, the place (a page of the shell's, or a first-party
// app's folder), its part, the kind of device and of connection, and the shell's build. Never a path, an id, a name, an
// app of anyone else's, or who: anything else is dropped by the reader (readTimings).
//
// The wire (POST /api/cloud/shell-timings, or GUEST_TIMINGS signed out): { version, device, desktop?, net, rows: [Timing] }, at
// most MAX_TIMINGS_BYTES → 202 { kept }. Each request is one "shell-timings" line in the Worker's log, which nomOS adds
// up by day and build (`nomos perf shell`).
//
// Pure: the page's side is the timing watch, its sending the error filing's.
import { FIRST_CONTENT } from "../../../../../packages/protocol/src/perf-reports.ts";
import { firstPartyDids, newApp } from "../../../app-moves.ts";
import { SHELL_PAGES } from "../../shell/pages.ts";
import own from "../../../own-apps.json" with { type: "json" };

/**
 * What is timed. A load, from its navigation: `first-byte`, `first-paint` and `largest-paint` (the web vitals' rules).
 * Home also counts the final request to its first byte, that byte to each paint, and when the shell takes over from the first picture.
 * `press` and `key`: from the input to the paint after it. `scroll`: the longest slow frame (50 ms or more; else 0) while
 * the person scrolled once, where the browser tells of them (Chromium). Opens end at the paint after what was opened shows: `open`,
 * from the press to an app's page that had to load; `switch`, to one that was ready; `page`, to a page of the shell's own
 * (its lists may still load); `open-load`, from the navigation that landed on an app. `left`: an open the person left
 * before it showed, for as long as they waited; one left while its file was still looked up isn't known here.
 * Opens also time the lookup, reading the record, preparing the build and grants, and launching the frame, or the wait to a
 * failure (`open-refused`) or until the person is asked to sign in or to press Open first (`open-asks`, no failure).
 * An app of ours that opened tells when its content is there: `open-content`, its first, by what it was, and
 * `list-complete`, its whole list, both from the press as `open` is. `content-pending` and `list-pending`: one that hadn't come when the
 * person left, the app failed, or its time was up (CONTENT_MS), for as long as they waited; never counted as come after.
 * After a load that landed on the app the same four run from the navigation, as `open-load` does, under names of their
 * own: `load-content`, `load-list`, `load-content-pending` and `load-list-pending`. A load and a press have different goals.
 */
export const WHATS = ["first-byte", "first-paint", "largest-paint", "request-byte", "byte-paint", "byte-largest", "home-handoff", "press", "key", "scroll", "open", "switch", "page", "open-load", "left", "open-lookup", "open-record", "open-prepare", "open-frame", "open-refused", "open-asks", "open-content", "list-complete", "content-pending", "list-pending", "load-content", "load-list", "load-content-pending", "load-list-pending"] as const;
export type What = (typeof WHATS)[number];

/** The shell's pages, by what the person sees; `link`: an address still being looked up; `app`: an app that isn't first-party. */
export const PAGES: readonly string[] = ["home", "new-tab", "start-page", ...new Set(Object.values(SHELL_PAGES).map((page) => page.timing)), "app"];
/** The part of the shell an input was in, or Welcome on a Home load, with its poster when that was the largest paint, or how a frame opened, what an open asks for first, or which content came. */
export const PARTS = ["header", "menu", "dialog", "assistant", "sidebar", "page", "welcome", "welcome-poster", "direct", "boot-cached", "boot-range", "boot-transfer", "sign-in", "press", "left", "timeout", ...FIRST_CONTENT] as const;
export type Part = (typeof PARTS)[number];

/** One of PAGES, or `app:<folder>` for an app of ours, by the DID only we can give one. */
export const appPlace = (did: string | undefined): string => {
  const dir = did && newApp(firstPartyDids(did)[0]!);
  return dir ? `app:${dir}` : "app";
};
/** A place as it may be logged: one of our own apps (own-apps.json, which the build checks) by its folder, any other as `app`. */
const readPlace = (v: unknown): string | undefined => {
  if (typeof v !== "string") return undefined;
  if (v.startsWith("app:")) return own.includes(v.slice(4)) ? v : "app";
  return PAGES.includes(v) ? v : undefined;
};

export const DEVICES = ["desktop chromium", "desktop webkit", "desktop gecko", "desktop other", "phone chromium", "phone webkit", "phone gecko", "phone other"] as const;
/** The browser's own guess of its connection's round trip: under 75 ms, under 200, or more. */
export const NETS = ["near", "mid", "far", "unknown"] as const;

/** Times of one kind in one place: how many, the longest, and how many in each step. */
export interface Timing {
  what: What;
  place: string;
  part?: Part;
  n: number;
  max: number;
  /** Step (stepOf) to count. */
  steps: Record<string, number>;
}
export interface Timings {
  version?: string;
  desktop?: true;
  device: (typeof DEVICES)[number];
  net: (typeof NETS)[number];
  rows: Timing[];
}

/** Step 0 is up to 16 ms, a frame; each after ends 2^(1/8) times later (9%); the last, 96, has all past a minute. */
const FIRST_MS = 16;
export const LAST_STEP = 96;
export const stepOf = (ms: number): number => (ms <= FIRST_MS ? 0 : Math.min(LAST_STEP, Math.ceil(8 * Math.log2(ms / FIRST_MS) - 1e-9)));

export const GUEST_TIMINGS = "/api/guest-timings";
export const MAX_TIMINGS_BYTES = 8 * 1024;
const MAX_ROWS = 100;
/** The most of each that one page has in the few minutes a request tells of: more is nobody's page. A load is one. */
const MOST: Record<What, number> = { "first-byte": 1, "first-paint": 1, "largest-paint": 1, "request-byte": 1, "byte-paint": 1, "byte-largest": 1, "home-handoff": 1, press: 1500, key: 5000, scroll: 1000, open: 300, switch: 300, page: 300, "open-load": 1, left: 300, "open-lookup": 300, "open-record": 300, "open-prepare": 300, "open-frame": 300, "open-refused": 300, "open-asks": 300, "open-content": 300, "list-complete": 300, "content-pending": 300, "list-pending": 300, "load-content": 1, "load-list": 1, "load-content-pending": 1, "load-list-pending": 1 };
/** And the most time a row's add up to: a page's few minutes, ten times over, as many keys can wait on one slow moment. */
const MOST_MS = 50 * 60_000;
/** A step's shortest time. */
const fromMs = (step: number) => (step ? FIRST_MS * 2 ** ((step - 1) / 8) : 0);
/** As a build is named in index.html (shellBuild). */
const BUILD = /^(?:[0-9a-f]{12}|dev)$/;
const whole = (v: unknown, max: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= max;
const among = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

function readRow(raw: unknown): Timing | undefined {
  const r = (raw ?? {}) as Record<string, unknown>;
  const place = readPlace(r.place);
  if (!among(WHATS, r.what) || !place || !whole(r.max, 3_600_000) || !r.steps || typeof r.steps !== "object") return undefined;
  const steps: Record<string, number> = {};
  let n = 0;
  let ms = 0;
  for (const [step, count] of Object.entries(r.steps)) {
    if (!/^\d{1,2}$/.test(step) || Number(step) > LAST_STEP || !whole(count, MOST[r.what]) || !count) return undefined;
    steps[Number(step)] = count;
    n += count;
    ms += count * fromMs(Number(step));
  }
  return n && n <= MOST[r.what] && ms <= MOST_MS ? { what: r.what, place, ...(among(PARTS, r.part) && { part: r.part }), n, max: r.max, steps } : undefined;
}

/** A request's body as it may be logged, only of the words above and no more than a page can have; undefined when it isn't one. */
export function readTimings(raw: Uint8Array | undefined): Timings | undefined {
  if (!raw) return undefined;
  let body: Record<string, unknown> | null;
  try {
    body = JSON.parse(new TextDecoder().decode(raw)) as typeof body;
  } catch {
    return undefined;
  }
  if (!body || !among(DEVICES, body.device) || !among(NETS, body.net) || !Array.isArray(body.rows) || body.rows.length > MAX_ROWS) return undefined;
  const version = typeof body.version === "string" && BUILD.test(body.version) ? body.version : undefined;
  const had: Partial<Record<What, number>> = {};
  const rows = body.rows.flatMap((raw) => {
    const r = readRow(raw);
    return r && (had[r.what] = (had[r.what] ?? 0) + r.n) <= MOST[r.what] ? [r] : [];
  });
  return { ...(version && { version }), ...(body.desktop === true && { desktop: true }), device: body.device, net: body.net, rows };
}

/** Them as a log line's fields: the rows as one text, so the log keeps no field for each step. */
export const timingFields = ({ rows, ...from }: Timings): Record<string, unknown> => ({ ...from, rows: JSON.stringify(rows) });

/** Times as they come, added up by what, where and part. */
export function timingRows() {
  let rows = new Map<string, Timing>();
  return {
    add(what: What, place: string, part: Part | undefined, ms: number) {
      if (!(ms >= 0)) return;
      const key = `${what} ${place} ${part ?? ""}`;
      const row = rows.get(key) ?? rows.set(key, { what, place, ...(part && { part }), n: 0, max: 0, steps: {} }).get(key)!;
      const step = stepOf(ms);
      row.n++;
      row.max = Math.max(row.max, Math.round(ms));
      row.steps[step] = (row.steps[step] ?? 0) + 1;
    },
    /** What was added since the last take, in as many requests as it needs (MAX_TIMINGS_BYTES, with room for the rest of one). */
    take(): Timing[][] {
      const requests: Timing[][] = [];
      let bytes = Infinity;
      for (const row of rows.values()) {
        const size = JSON.stringify(row).length + 1;
        if ((bytes += size) > MAX_TIMINGS_BYTES - 300 || requests.at(-1)!.length >= MAX_ROWS) (requests.push([]), (bytes = size));
        requests.at(-1)!.push(row);
      }
      rows = new Map();
      return requests;
    },
  };
}
