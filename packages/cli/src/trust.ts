// A copy of assistant-ui/board packages/cli/src/trust.ts at 46e5a595c0d3a053e316c5e72028081c5f8698a0: change it there, then pnpm -C packages/cli sync:board.
/**
 * The keys of the owner's devices this machine trusts, and the check of their signatures (AUI-465; the owner: "even if
 * the backend gets hacked, I don't want someone to be able to send messages as me"). The list is harness-launcher's
 * (AUI-869; harnessd's before it, AUI-738): `/etc/harness-launcher/paired-keys.json`, which only root writes (`sudo
 * harness-launcher run pair <code>`, `sudo harness-launcher run unpair <code>`), read here with the checks it is read
 * with there (root's file in root's folders, no link) and nowhere else from: no board's word adds to it, and nothing this
 * CLI or an agent runs can write it. While that file isn't there, harnessd's (`/etc/harnessd/paired-keys.json`, the same
 * format) is read the same way, for a machine still on harnessd or not paired anew yet; once it is, harnessd's counts for
 * nothing. `board pair <code>` only finds the key on the boards and prints the command its owner runs.
 *
 * Before the owner's words reach the agent (the stream's events and what waits at its start, `board thread`, `board
 * session`, the Stop hook's outcomes), the CLI checks each message or answer the board says is a person's: signed
 * (@statewire/signature, `owner.words`) by a key on that list, for this board's file and this place, over these words,
 * these files, its mode, the message it replies to and the step it quotes (an answer: the question it answers), at
 * about the time the board says (an event heard as it comes: within a day of this machine's clock), and never seen on
 * another message. Anything else is marked unverified, with why; so is a signature of the first format (`{ p, s }`).
 * The check is on once a paired list is there (even empty), or once a device was paired here before AUI-738 (the
 * old `devices.json` says only that: none of its keys is trusted); before that, nothing is marked: a machine that never
 * paired has nothing to check against.
 *
 * What a signature can't cover: a teammate's words (they are information already), the agent's own, the board's lines,
 * and anything a board command prints (`board show` and the rest are the board's text): the owner's words count as
 * theirs only as this CLI hands them over.
 */
import { createHash, randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { SKEW_MS, verify as verifySignature, type StatewireSignature } from "@statewire/signature";
import { boards, configDir, readJson, writeJson } from "./config.ts";
import { personalInbox } from "./inbox.ts";
import type { By, Message, Step } from "./protocol.ts";
import { printable } from "./remote.ts";
import type { SessionMessage } from "./session.ts";
import { clipPasted, plainPasted } from "./pasted.ts";
import { WORDS_EVENT, askedOf, isLegacy, placeOf, samePlace, signedText, signedWordsOf, wordsAudience, type Signature } from "./signing.ts";
import { QUESTION_CHANGED, unmarked, type Check } from "./text.ts";

/** harness-launcher's list of the keys paired on this machine: root's alone. */
export const PAIRED_KEYS = "/etc/harness-launcher/paired-keys.json";
/** harnessd's list, read only while harness-launcher's isn't there. */
export const HARNESSD_PAIRED_KEYS = "/etc/harnessd/paired-keys.json";
/** A key harness-launcher (or harnessd) paired: `name` is the device's, as its owner gave it. */
export type PairedKey = StatewireSignature.PairedKey & { pairedAt?: string };
/** What this machine checks against: the paired keys, or none, whether it checks at all, and the file they came from. */
type Paired = { checking: boolean; keys: PairedKey[]; problem?: string; file?: string };

let pairedHere: PairedKey[] | null | undefined;
/** The tests' own paired list, in their process (null: no list); nothing outside a process can set it. */
export const setPairedKeys = (keys: PairedKey[] | null | undefined) => void (pairedHere = keys);

/** Throws unless `dir` and every folder above it, links followed, are folders only root can write to (harness-launcher's checkRootOnly). */
function rootOnly(dir: string): void {
  for (let at = realpathSync(dir); ; at = dirname(at)) {
    const folder = lstatSync(at);
    if (!folder.isDirectory() || folder.uid !== 0 || (folder.mode & 0o022) !== 0) throw new Error(`${at} must be a folder only root can write to`);
    if (at === dirname(at)) return;
  }
}
/** A file only root can write to, in folders only root can write to, never through a link; undefined when there is none. */
function readRootFile(file: string): string | undefined {
  let link: boolean;
  try {
    link = lstatSync(file).isSymbolicLink();
  } catch {
    return undefined;
  }
  rootOnly(dirname(file));
  if (link) throw new Error(`${file} is a link`);
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) throw new Error(`${file} must be a file only root can write to`);
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}
const isPairedKey = (k: unknown): k is PairedKey => {
  const x = k as Partial<PairedKey> | null;
  return !!x && typeof x === "object" && typeof x.kid === "string" && x.alg === "ES384" && typeof x.key === "string" && typeof x.name === "string";
};
/** Whether a device was paired here before AUI-738 (`devices.json`): only that the check is on, never a key. */
const pairedBefore = (): boolean => {
  const file = readJson<{ devices?: unknown; removed?: unknown }>(join(configDir(), "devices.json"), {});
  return (Array.isArray(file.devices) && file.devices.length > 0) || (Array.isArray(file.removed) && file.removed.length > 0);
};
/** The paired list as this machine has it. A list that isn't root's alone, or isn't a list, trusts no key (the check stays on). */
function paired(): Paired {
  if (pairedHere !== undefined) return pairedHere === null ? { checking: pairedBefore(), keys: [] } : { checking: true, keys: pairedHere };
  return readPaired();
}
/**
 * The list in the first of `files` that is there (harness-launcher's, else harnessd's), read as harness-launcher reads
 * it: a later file counts only while every one before it is absent, never because one before it is broken.
 */
export function readPaired(...files: string[]): Paired {
  const [file, ...rest] = files.length ? files : [PAIRED_KEYS, HARNESSD_PAIRED_KEYS];
  let text: string | undefined;
  try {
    text = readRootFile(file!);
  } catch (error) {
    return { checking: true, keys: [], problem: error instanceof Error ? error.message : String(error), file };
  }
  if (text === undefined) return rest.length ? readPaired(...rest) : { checking: pairedBefore(), keys: [] };
  try {
    const keys = (JSON.parse(text) as { keys?: unknown }).keys;
    if (!Array.isArray(keys) || !keys.every(isPairedKey)) throw new Error("not a list of paired keys");
    return { checking: true, keys: keys.map((k) => ({ ...k, name: printable(k.name).replace(/\s+/g, " ").trim().slice(0, 60) || "a device" })), file };
  } catch (error) {
    return { checking: true, keys: [], problem: `${file}: ${error instanceof Error ? error.message : String(error)}`, file };
  }
}
/** The keys paired on this machine. */
export const pairedKeys = (): PairedKey[] => paired().keys;
/** The file the paired keys are read from (undefined: none is there, or the tests' own list). */
export const pairedFile = (): string | undefined => paired().file;
/** Whether this machine checks signatures (see above). */
export const checking = (): boolean => paired().checking;
/** Why the paired list trusts nothing here, when it is there but unreadable. */
export const pairedProblem = (): string | undefined => paired().problem;

/** How long a delivery is remembered: past a day (the oldest a live event's signature may be) a delivery again is old anyway. */
const DELIVERED_KEPT_MS = 3 * 24 * 3600_000;
const FILES_KEPT = 2000;

const fileName = (key: string) => createHash("sha256").update(key).digest("base64url");
/** How long a keep half made by another process (its file there, its value not yet) is waited for (AUI-899). */
const HALF_KEPT_WAIT_MS = 2000;
/**
 * Keeps `value` under `key` in `dir` once: one file per key, so of two processes (the stream, a hook, board thread, the
 * streams of every agent on this machine, which hear the owner's words at once) only one keeps it, and the check and
 * the keep are one step. The value is written whole to a file of this process's own, then linked in under the key's
 * name: link() makes the name or fails when it is there, so no process ever reads a kept file before its value is in
 * it (AUI-899: with the name made first and the value written after, a stream that read the file between the two read
 * nothing, not this message's id, and marked a fresh message a replay). Answers the value kept before, or undefined
 * when this call kept it. A store it can't write answers "?" (counted as kept before: fail closed).
 */
function keepOnce(dir: string, key: string, value: string): string | undefined {
  const name = fileName(key);
  const path = join(configDir(), dir, name.slice(0, 2), name);
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const own = `${path}.${process.pid}.${randomBytes(6).toString("hex")}`;
    writeFileSync(own, value, { flag: "wx", mode: 0o600 });
    try {
      linkSync(own, path);
      return undefined;
    } finally {
      rmSync(own, { force: true });
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return "?";
    return keptAt(path);
  }
}
/**
 * The value kept at `path`. An empty file is another process's keep half made (a CLI from before AUI-899, still running,
 * makes the name first and writes the value after): waited for, up to HALF_KEPT_WAIT_MS, then "?" (fail closed).
 */
function keptAt(path: string): string {
  const until = performance.now() + HALF_KEPT_WAIT_MS;
  for (;;) {
    let kept: string;
    try {
      kept = readFileSync(path, "utf8");
    } catch {
      return "?";
    }
    if (kept !== "") return kept;
    if (performance.now() >= until) return "?";
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
  }
}

/** Whether a nonce was seen on something else than `id` (a replay); else it is kept for `id`. Atomic across processes. */
function replayed(nonce: string, id: string): boolean {
  const had = keepOnce("nonces", nonce, id);
  return had !== undefined && had !== id;
}

let pruned = false;
/** Deliveries older than DELIVERED_KEPT_MS go, once a process. */
function pruneDelivered(dir: string) {
  if (pruned) return;
  pruned = true;
  const cut = Date.now() - DELIVERED_KEPT_MS;
  try {
    for (const sub of readdirSync(dir)) for (const f of readdirSync(join(dir, sub))) if (statSync(join(dir, sub, f)).mtimeMs < cut) rmSync(join(dir, sub, f), { force: true });
  } catch {}
}

/**
 * The owner's words handed to an agent on this machine as they come (an event, or what waits at a stream's start): the
 * first time, undefined; again (the board delivered the same message or answer twice, to this agent or another of this
 * machine's), when it was first handed over. Kept for the machine, not per agent, and atomic across processes.
 */
export function delivered(key: string): string | undefined {
  const dir = "delivered";
  pruneDelivered(join(configDir(), dir));
  const had = keepOnce(dir, key, new Date().toISOString());
  return had === "?" ? "an earlier time" : had;
}

/**
 * The messages a board CLI on this machine posted as an agent (`board reply`, the channel's reply tool): a message the
 * board says one of the owner's agents wrote, that none here posted, is the board's word (AUI-465: the board can post as
 * the owner's agent, and nom instructs its builders on the board). One file each, as the nonces.
 */
export const notePosted = (board: string, id: string, posted: Posted): void => void keepOnce("posted", `${board}|${id}`, postedHash(posted));
/** What a CLI here sent in a `message.post`, as the board keeps it: `step` the quoted step's id, `files` the attachment ids. */
export type Posted = { task: string; text: string; replyTo?: string; step?: string; mode?: string; kind?: string; dictated?: boolean; files?: readonly string[] };
/**
 * What a post is kept by: all it said, its words as the board keeps them and where it put them (its task, the message it
 * replies to, the step it quotes, its mode, kind and files), so the board can't serve its id with other words, or with
 * these words under another question.
 */
const postedHash = (p: Posted) =>
  createHash("sha256")
    .update(JSON.stringify([p.task, p.replyTo ?? null, p.step ?? null, p.mode ?? null, p.kind ?? "text", !!p.dictated, p.files ?? [], signedText(p.text)]))
    .digest("base64url");
/** What this machine kept for a post by its id, or undefined when no CLI here posted it. */
function postedAs(board: string, id: string): string | undefined {
  const name = fileName(`${board}|${id}`);
  const path = join(configDir(), "posted", name.slice(0, 2), name);
  return existsSync(path) ? keptAt(path) : undefined;
}

const filesFile = () => join(configDir(), "signed-files.json");
/** The SHA-256 a signed message gave a file, for `board attachment get` to check its bytes by. */
export const signedFileHash = (id: string): string | undefined => readJson<Record<string, string>>(filesFile(), {})[id];
function keepFileHashes(hashes: [string, string][]): void {
  if (!hashes.length) return;
  const all = readJson<Record<string, string>>(filesFile(), {});
  if (hashes.every(([id, h]) => all[id] === h)) return;
  for (const [id, h] of hashes) all[id] = h;
  const keys = Object.keys(all);
  try {
    writeJson(filesFile(), keys.length > FILES_KEPT ? Object.fromEntries(keys.slice(-FILES_KEPT).map((k) => [k, all[k]!])) : all);
  } catch {}
}

export type Why = "unsigned" | "legacy" | "unknown" | "bad" | "changed" | "redacted" | "elsewhere" | "asked" | "stale" | "old" | "replayed" | "duplicate" | "unposted" | "reposted";
/** A check's answer: signed by `device` (its name in the paired list), or why not. */
type Verdict = { ok: true; device: string } | { ok: false; why: Why };

const WHY: Record<Why, string> = {
  unsigned: "not signed by a paired device",
  legacy: "signed in the first format, which is no longer checked (its device signs anew once it is paired with harness-launcher)",
  unknown: "signed by a device not paired here",
  bad: "its signature doesn't check out",
  changed: "changed since it was signed",
  redacted: "a secret was taken out of it after it was signed",
  elsewhere: "signed for another place",
  asked: QUESTION_CHANGED,
  stale: "signed at another time than it says",
  old: "signed more than a day ago",
  replayed: "a signature already seen on another message",
  duplicate: "another message here has the same id",
  unposted: "from the board: no board CLI on this machine posted it",
  reposted: "changed since a board CLI on this machine posted it (its words, task, reply, quoted step, mode or files)",
};

/**
 * A message the board says one of the reader's owner's agents wrote: posted by a board CLI on this machine as it reads
 * (these words on this task, replying to this message, quoting this step, in this mode, with these files), or else the
 * board's word (unposted; anything of it changed since it was posted here: reposted). Undefined: nothing to say.
 */
export function checkAgentMessage(m: Pick<Message, "id" | "task" | "text" | "replyTo" | "step" | "mode" | "kind" | "dictated" | "attachments">, board: string): Verdict | undefined {
  const kept = postedAs(board, m.id);
  if (kept === undefined) return no("unposted");
  const served = postedHash({ task: m.task, text: m.text, replyTo: m.replyTo, step: m.step?.id, mode: m.mode, kind: m.kind, dictated: m.dictated, files: m.attachments?.map((a) => a.id) });
  return kept === served ? undefined : no("reposted");
}
/** Whether `by` is one of an owner's agents (`member` the owner, when given). */
export const byAgent = (by: By | undefined, member?: string): by is { member: string; agent: string } => !!by && by !== "board" && !!by.agent && (member === undefined || by.member === member);
/** The mark an unverified message carries where the agent reads it. */
export const unverified = (why: Why): string => `unverified: ${WHY[why]}`;

/** What the words should be, where the CLI read them. */
export type Expected = {
  /** The board's prefix, or `workspace` for a session's. */
  board: string;
  /** The places it may be signed for (a task's key; a step's answer; a session). */
  targets: string[];
  text: string;
  files?: readonly { id: string; size: number }[];
  /** When the board says they were written (or last edited), ms. */
  at: number;
  /** What its nonce belongs to: the message's id, or the answer's place. */
  id: string;
  /** The board took a secret out of it: a changed text says so. */
  redacted?: boolean;
  /** A message's mode, the message it replies to and the step it quotes, as the board says (none: none was signed). */
  mode?: string;
  replyTo?: string;
  step?: string;
  /** An answer's question (askedOf the step as the board says it is now): the one its device signed. */
  asked?: string;
  /** This machine's time, for an event heard as it comes: its signature must be younger than a day, by this machine's clock. */
  live?: number;
};

const no = (why: Why): Verdict => ({ ok: false, why });

/** What the words of `board` (a prefix, or `workspace`) are signed for: the MCP server of its file as attached here. */
function audOf(board: string): string | undefined {
  const url = board === "workspace" ? personalInbox()?.url : boards()[board]?.url;
  // Words are signed for an http(s) URL only: the check throws on any other.
  return url && URL.canParse(url) && /^https?:$/.test(new URL(url).protocol) ? wordsAudience(url, board) : undefined;
}

const REASONS: Record<StatewireSignature.VerifyReason, Why> = { malformed: "bad", invalid: "bad", unpaired: "unknown", "wrong-place": "elsewhere", stale: "stale", replayed: "replayed" };

/** Checks a signature (anything the board handed over as one) against what the words should be. */
export async function verify(raw: unknown, expected: Expected): Promise<Verdict> {
  if (raw === undefined || raw === null) return no("unsigned");
  if (isLegacy(raw)) return no("legacy");
  const signed = signedWordsOf(raw);
  if (!signed) return no("bad");
  const { data, signature } = signed;
  const aud = audOf(expected.board);
  // The place it says: one of the places these words may be signed for, exactly (statewire's own check of `to` lets a
  // signature name more than the receiver's place).
  const place = expected.targets.map((t) => placeOf(expected.board, t)).find((p) => p && samePlace(signature.to, p));
  if (!aud) return no("elsewhere");
  const now = expected.live ?? expected.at;
  const result = await verifySignature(signature, data, {
    aud,
    event: WORDS_EVENT,
    ...(place && { to: place as Record<string, string> }),
    at: expected.at,
    now,
    paired: pairedKeys(),
    // Kept with what it belongs to: the same words read again (a reread, the stream after `board thread`) are no replay.
    seen: { seen: async (nonce, _at, id) => replayed(nonce, id ?? expected.id) },
    id: expected.id,
  });
  if (!result.ok) {
    if (result.reason === "stale" && expected.live !== undefined && Number.isFinite(expected.at) && Math.abs(expected.at - signature.iat) <= SKEW_MS) return no("old");
    return no(REASONS[result.reason]);
  }
  if (!place) return no("elsewhere");
  if (expected.asked !== undefined && data.asked !== expected.asked) return no("asked");
  if (data.text !== signedText(expected.text)) return no(expected.redacted ? "redacted" : "changed");
  // What changes what the words mean is signed with them: the same, or none on both.
  if ((data.mode ?? "") !== (expected.mode ?? "") || (data.replyTo ?? "") !== (expected.replyTo ?? "") || (data.quotes ?? "") !== (expected.step ?? "")) return no("changed");
  const signedFiles = (data.files ?? []).map((f) => `${f.id}:${f.size}`);
  const files = (expected.files ?? []).map((f) => `${f.id}:${f.size}`);
  if (signedFiles.length !== files.length || signedFiles.some((f, i) => f !== files[i])) return no("changed");
  keepFileHashes((data.files ?? []).flatMap((f) => (f.sha256 ? [[f.id, f.sha256] as [string, string]] : [])));
  return { ok: true, device: result.signer.name };
}

/** A verdict as the texts read it (text.ts Check): the device's name, or the mark. */
export const checkOf = (v: Verdict): Check => (v.ok ? { signed: v.device } : { unverified: unverified(v.why), why: v.why });

/** Whether `by` is a person in person (not the board's line, not an agent): words a signature can vouch for. */
export const inPerson = (by: By | undefined): by is { member: string } => !!by && by !== "board" && !by.agent;

/**
 * A board's message that is its reader's owner's words, whatever its kind: signed over its words, files, task, mode, the
 * message it replies to and the step it quotes. One with no signature that may be an answer the board wrote into the
 * conversation for a step is that answer's check (`answer`, checkEcho). `live`: heard as it comes, now.
 */
export async function checkMessage(m: Message, board: string, o: { answer?: () => Promise<Verdict | undefined>; live?: number; quoted?: QuotedStep } = {}): Promise<Verdict> {
  if (m.sig === undefined) return (await o.answer?.()) ?? no("unsigned");
  // A message that quotes a step is signed for what that step asks (askedOf), as the task has it now: one the task
  // doesn't have (or the caller didn't read) can't be what was signed.
  const asked = m.step ? (o.quoted ? askedOf(o.quoted) : NO_STEP) : undefined;
  return verify(m.sig, {
    ...(asked !== undefined && { asked }),
    board,
    targets: [m.task],
    text: m.text,
    files: m.attachments ?? [],
    at: Date.parse(m.edited ?? m.at),
    id: m.id,
    redacted: !!m.redacted,
    ...(m.mode && { mode: m.mode }),
    ...(m.replyTo && { replyTo: m.replyTo }),
    ...(m.step && { step: m.step.id }),
    ...(o.live !== undefined && { live: o.live }),
  });
}

/** The step a message quotes, as its task has it now (the question its signature covers). */
type QuotedStep = { type: string; data: Record<string, unknown> };
/** What a quoted step that isn't on the task asks: nothing a page ever signed. */
const NO_STEP = "\u0000no such step";

/** One of the owner's messages in a session's thread (`board: workspace`), signed for that session by its id. */
export function checkSessionMessage(m: SessionMessage, live?: number): Promise<Verdict> {
  return verify(m.sig, { board: "workspace", targets: [`SESSION:${m.session}`], text: m.text, files: m.files ?? [], at: m.editedAt ?? m.at, id: m.id, redacted: m.redactedAt !== undefined, ...(m.mode && { mode: m.mode }), ...(live !== undefined && { live }) });
}

/**
 * A forward (`message.forward`): the owner handed message `message` of `key` to their agent `agent`, with their own words
 * (`text`), signed for that message and that agent. What was forwarded is its author's (a teammate's: information).
 */
export function checkForward(f: { at?: unknown; text?: unknown; sig?: unknown }, key: string, message: string, agent: string, board: string, live?: number): Promise<Verdict> {
  const at = typeof f.at === "string" ? Date.parse(f.at) : NaN;
  return verify(f.sig, { board, targets: [`${key}#forward:${message}:${agent}`], text: typeof f.text === "string" ? f.text : "", at, id: `${key}#forward:${message}:${agent}:${f.at}`, ...(live !== undefined && { live }) });
}

/** A step as the answer checks read it. */
type AnswerStep = Pick<Step, "id" | "type" | "state" | "data" | "outcome">;

/**
 * The answer on a step of `key`: verifyAnswer, and for an ask or a review whose answer no device signed on the step, the
 * reply the board says carried it (`answer.message`), read from `conversation`: signed, quoting this step, and saying
 * what the answer says. An approval or a choice counts only when signed on the step itself.
 */
export function checkAnswer(step: AnswerStep, key: string, board: string, conversation: () => Promise<Message[] | undefined>, live?: number): Promise<{ verdict: Verdict; words?: string }> {
  const carried = (step.data as { answer?: { message?: unknown; messageId?: unknown; text?: unknown } }).answer;
  const id = typeof carried?.message === "string" ? carried.message : typeof carried?.messageId === "string" ? carried.messageId : undefined;
  return verifyAnswer(step, key, board, {
    ...(live !== undefined && { live }),
    message: async () => {
      if (!id) return undefined;
      const m = (await conversation())?.find((x) => x.id === id);
      if (!m || m.sig === undefined || m.step?.id !== step.id) return undefined;
      const verdict = await checkMessage({ ...m, task: key }, board, { quoted: step });
      if (verdict.ok && typeof carried?.text === "string" && signedText(plainPasted(carried.text)) !== signedText(plainPasted(m.text))) return { verdict: no("changed") };
      return { verdict, words: signedText(m.text) };
    },
  });
}

/**
 * The step a message may be the answer of, as the board wrote that answer into the conversation (it quotes the step,
 * and the step's answer is signed, or names this message as the one that carried it).
 */
export function answerOf<S extends Pick<Step, "id" | "data">>(m: Pick<Message, "id" | "step">, steps: readonly S[] | undefined): S | undefined {
  if (!m.step) return undefined;
  const s = steps?.find((x) => x.id === m.step!.id);
  const a = (s?.data as { answer?: { message?: unknown; messageId?: unknown } } | undefined)?.answer;
  return s && (a?.message === m.id || a?.messageId === m.id || signedAnswers(s.data).length) ? s : undefined;
}

/**
 * A message the board wrote for an answer given on a step (it quotes the step), checked as that answer: good when the
 * answer is, and the message says what was signed (an ask's words; an approval's Approved or Rejected; a choice's
 * options by their labels). Anything else it says is nobody's signed words.
 */
export async function checkEcho(m: Pick<Message, "text">, step: AnswerStep, key: string, board: string, conversation: () => Promise<Message[] | undefined>): Promise<Verdict> {
  const { verdict, words } = await checkAnswer(step, key, board, conversation);
  if (!verdict.ok) return verdict;
  const entries = signedAnswers(step.data);
  const pieces = entries.length ? entries.map((e) => signedText(e.text)) : words !== undefined ? [words] : [];
  const said = signedText(m.text);
  const echoes =
    step.type === "user.approve" ? pieces.some((p) => (isYes(p) && said === "Approved") || approvalNotes(p).includes(said)) : step.type === "user.choose" ? pieces.some((p) => chosen(p, step.data.options).includes(said)) : pieces.includes(said);
  return echoes ? verdict : no("unsigned");
}

/** A step's signed answer as the board keeps it (`data.signed`): each answer given on it, with its signature. */
export type SignedAnswer = { text: string; at: string; sig: Signature };
export function signedAnswers(data: unknown): SignedAnswer[] {
  const list = (data as { signed?: unknown } | undefined)?.signed;
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const x = e as { text?: unknown; at?: unknown; sig?: unknown };
    const sig = signedWordsOf(x?.sig) ?? (isLegacy(x?.sig) ? x.sig : undefined);
    return typeof x?.text === "string" && typeof x.at === "string" && sig ? [{ text: x.text, at: x.at, sig }] : [];
  });
}

/**
 * A person's answer on a step (an ask, a choice, an approval): every answer given on it signed by a paired device for
 * this step and this question (askedOf), and what the board made of it the same (an approval's yes or no and its note;
 * a choice's note; an ask's words). Answers the verdict and the words as signed, the answer to show. `message`: for an
 * ask or a review with no answer of its own signed, the check of the reply that carried it (checkAnswer). `live`: the
 * newest answer must be younger than a day by this machine's clock.
 */
export async function verifyAnswer(step: { id: string; type: string; state: string; data: Record<string, unknown>; outcome?: { kind: string; at: string; note?: string } }, key: string, board: string, o: { message?: () => Promise<{ verdict: Verdict; words?: string } | undefined>; live?: number } = {}): Promise<{ verdict: Verdict; words?: string }> {
  const entries = signedAnswers(step.data);
  if (!entries.length) {
    if (step.type !== "user.ask" && step.type !== "user.review") return { verdict: no("unsigned") };
    return (await o.message?.()) ?? { verdict: no("unsigned") };
  }
  const target = `${key}#${step.id}`;
  const asked = askedOf(step);
  let first: Verdict | undefined;
  for (const [i, e] of entries.entries()) {
    const last = i === entries.length - 1;
    const v = await verify(e.sig, { board, targets: [target], text: e.text, at: Date.parse(e.at), id: `${target}#${i}`, asked, ...(last && o.live !== undefined && { live: o.live }) });
    if (!v.ok) return { verdict: v };
    first ??= v;
  }
  const words = entries.map((e) => signedText(e.text)).join("\n");
  const answer = (step.data.answer as { text?: unknown } | undefined)?.text;
  if (step.type === "user.ask" || step.type === "user.review") {
    // The board keeps a step's last SIGNED_KEPT signed answers (the board's task-ops.ts), the text all of them: past that, its end.
    const text = typeof answer === "string" ? signedText(answer) : undefined;
    if (text !== undefined && text !== words && !(entries.length >= SIGNED_KEPT && text.endsWith(`\n${words}`))) return { verdict: no("changed") };
  }
  // What the board made of the words is what the agent reads (the outcome's note): it is what they say, or there is none.
  const note = step.outcome?.note;
  if (step.type === "user.approve") {
    const said = step.state === "doing" || step.outcome?.kind === "done";
    if (isYes(words) !== said) return { verdict: no("changed") };
    if (note !== undefined && !approvalNotes(words).includes(note)) return { verdict: no("changed") };
  }
  if (step.type === "user.choose" && note !== undefined && !chosen(words, step.data.options).includes(note)) return { verdict: no("changed") };
  return { verdict: first!, words };
}

/** How many signed answers the board keeps on a step (the board's task-ops.ts SIGNED_KEPT). */
const SIGNED_KEPT = 20;

/** Whether an approval's words say yes (the board's task-ops.ts decided). */
export const isYes = (text: string) => /^(approve|approved|yes|ok|send)\b/i.test(text.trim());
/** The words after an approval's yes or no ("approve: after 5pm" → "after 5pm"). */
export const approvalReason = (text: string) => text.trim().replace(/^[a-z]+[\s:,.-]*/i, "");
/** An approval's outcome note as the board writes it from the words (the board's task-ops.ts decided): Approved or Rejected, and the rest. */
const approvalNotes = (text: string) => {
  const reason = approvalReason(text);
  return noted(`${isYes(text) ? "Approved" : "Rejected"}${reason ? `: ${reason}` : ""}`);
};
/**
 * A person's words as the board's note has them: whole, or cut at 4,000 characters as it cuts them now, or with their
 * pasted marks closed. A cut after a space loses the space where the note, or the message it is posted as, is stored.
 */
const noted = (words: string) => {
  const cut = words.slice(0, 4000);
  return [cut, cut.trimEnd(), clipPasted(words, 4000)];
};
/**
 * A choice's words as the board writes its outcome note (the board's task-ops.ts decided): each option by its label, any
 * other words as they are. An option said as a list prints it, "Tuesday (recommended)", is that option, and the board
 * keeps those words as the note; the Board's builds 708 and 709 wrote the option's label there, and their answers stay:
 * both, and nothing else.
 */
function chosen(text: string, raw: unknown): string[] {
  const options = (Array.isArray(raw) ? raw : []) as { id?: unknown; label?: unknown }[];
  const labeled = (x: string) => (o: { label?: unknown }) => typeof o.label === "string" && o.label.toLowerCase() === x.toLowerCase();
  const exact = (x: string) => options.find((o) => o.id === x) ?? options.find((o) => typeof o.id === "string" && typeof o.label === "string" && (o.id.toLowerCase() === x.toLowerCase() || labeled(x)(o)));
  const printed = (x: string) => exact(x) ?? (unmarked(x) === x ? undefined : options.find((o) => typeof o.id === "string" && labeled(unmarked(x))(o)));
  const t = text.trim();
  // Picks only when the words are an option whole or a list of nothing but options; else the words, whole (the board's task-ops.ts decided).
  const picked = (find: typeof exact) => {
    const parts = find(t) ? [t] : t.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
    return parts.length && parts.every((x) => find(x)) ? [...new Set(parts.map((x) => find(x)!.label as string))].join(", ").slice(0, 4000) : undefined;
  };
  const asIs = picked(exact);
  if (asIs !== undefined) return [asIs];
  const words = noted(t);
  const pick = picked(printed);
  return pick === undefined ? words : [pick, ...words];
}
