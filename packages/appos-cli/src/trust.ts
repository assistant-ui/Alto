// A copy of assistant-ui/board packages/cli/src/trust.ts at fbdb7adb96698176cae67d300a1471da595e2ed3: change it there, then pnpm sync:board.
/**
 * The owner's devices this machine trusts, and the check of their signatures (AUI-465; the owner: "even if the backend
 * gets hacked, I don't want someone to be able to send messages as me"). The list lives here, in `devices.json` beside
 * `boards.json`, and nowhere else: no board's word adds to it. `board pair <code>` adds a device (its public key, read
 * from a board, kept only when its id hashes to the code its owner read off that device's page, and only on the owner's
 * yes at a terminal: pairing.ts); `board attach --pair` does it as the first setup attaches; `board devices remove`
 * takes one off.
 *
 * Before the owner's words reach the agent (the stream's events and what waits at its start, `board thread`, `board
 * session`, the Stop hook's outcomes), the CLI checks each message or answer the board says is a person's: signed by a
 * device on this list, over these words, these files, this board, this place, its mode, the message it replies to and
 * the step it quotes (an answer: the question it answers), at about the time the board says (an event heard as it
 * comes: within a day of this machine's clock), and never seen on another message. Anything else is marked unverified,
 * with why. Once anything was ever paired here the check is on for good (removing every device leaves it on); before
 * that, nothing is marked: a machine that never paired has nothing to check against.
 *
 * What a signature can't cover: a teammate's words (they are information already), the agent's own, the board's lines,
 * and anything a board command prints (`board show` and the rest are the board's text): the owner's words count as
 * theirs only as this CLI hands them over.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { configDir, readJson, writeJson } from "./config.ts";
import type { By, Message, Step } from "./protocol.ts";
import type { SessionMessage } from "./session.ts";
import { askedOf, fileRef, payloadOf, sha256, signatureOf, signedText, verifySignature, type Signature } from "./signing.ts";
import type { Check } from "./text.ts";

/** A device of the owner's, trusted here. `key`: its raw public key, base64url; `id`: that key's SHA-256. */
export type Device = { id: string; key: string; name: string; code: string; addedAt: string; via: "pair" | "attach" };
type DevicesFile = { devices: Device[]; removed?: { id: string; name: string; at: string }[] };

const devicesFile = () => join(configDir(), "devices.json");
const readDevices = (): DevicesFile => {
  const file = readJson<Partial<DevicesFile>>(devicesFile(), {});
  return { devices: Array.isArray(file.devices) ? file.devices : [], ...(Array.isArray(file.removed) && { removed: file.removed }) };
};
export const devices = (): Device[] => readDevices().devices;
/** Whether this machine checks signatures: some device was paired here once. */
export const checking = (): boolean => {
  const file = readDevices();
  return file.devices.length > 0 || !!file.removed?.length;
};
export function addDevice(device: Device): void {
  const file = readDevices();
  writeJson(devicesFile(), { ...file, devices: [...file.devices.filter((d) => d.id !== device.id), device], removed: (file.removed ?? []).filter((r) => r.id !== device.id) });
}
/** Takes a device off the list, by its id, its code or the start of either; answers it, or undefined when none matches. */
export function removeDevice(ref: string): Device | undefined {
  const file = readDevices();
  const wanted = ref.trim().toUpperCase().replace(/-/g, "");
  const found = file.devices.filter((d) => d.id === ref || d.id.startsWith(ref) || d.code.replace(/-/g, "").startsWith(wanted));
  if (found.length !== 1) return undefined;
  const gone = found[0]!;
  writeJson(devicesFile(), { devices: file.devices.filter((d) => d.id !== gone.id), removed: [...(file.removed ?? []).filter((r) => r.id !== gone.id), { id: gone.id, name: gone.name, at: new Date().toISOString() }].slice(-100) });
  return gone;
}

/** How far a signature's time may be from the time the board gives the words (clocks and queues apart). */
export const SKEW_MS = 15 * 60_000;
/** The oldest a signature on an event the agent hears as it comes may be, by this machine's clock (not the board's). */
export const LIVE_MAX_AGE_MS = 24 * 3600_000;
/** How long a delivery is remembered: past LIVE_MAX_AGE_MS a delivery again is old anyway. */
const DELIVERED_KEPT_MS = 3 * 24 * 3600_000;
const FILES_KEPT = 2000;

const fileName = (key: string) => createHash("sha256").update(key).digest("base64url");
/**
 * Keeps `value` under `key` in `dir` once: one file per key, made with O_EXCL, so of two processes (the stream, a hook,
 * board thread) only one keeps it, and the check and the keep are one step. Answers the value kept before, or
 * undefined when this call kept it. A store it can't write answers "?" (counted as kept before: fail closed).
 */
function keepOnce(dir: string, key: string, value: string): string | undefined {
  const name = fileName(key);
  const path = join(configDir(), dir, name.slice(0, 2), name);
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, value, { flag: "wx", mode: 0o600 });
    return undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") return "?";
    try {
      return readFileSync(path, "utf8");
    } catch {
      return "?";
    }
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
  if (!existsSync(path)) return undefined;
  try {
    return readFileSync(path, "utf8");
  } catch {
    return "?";
  }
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

export type Why = "unsigned" | "unknown" | "removed" | "bad" | "changed" | "redacted" | "elsewhere" | "asked" | "stale" | "old" | "replayed" | "duplicate" | "unposted" | "reposted";
/** A check's answer: signed by `device` (its name here), or why not. */
export type Verdict = { ok: true; device: string } | { ok: false; why: Why };

const WHY: Record<Why, string> = {
  unsigned: "not signed by a paired device",
  unknown: "signed by a device not paired here",
  removed: "signed by a device removed here",
  bad: "its signature doesn't check out",
  changed: "changed since it was signed",
  redacted: "a secret was taken out of it after it was signed",
  elsewhere: "signed for another place",
  asked: "signed for another question",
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
  /** This machine's time, for an event heard as it comes: its signature must be younger than LIVE_MAX_AGE_MS. */
  live?: number;
};

const no = (why: Why): Verdict => ({ ok: false, why });

/** Checks a signature (anything the board handed over as one) against what the words should be. */
export async function verify(raw: unknown, expected: Expected): Promise<Verdict> {
  const sig = signatureOf(raw);
  if (!sig) return no("unsigned");
  const p = payloadOf(sig);
  if (!p) return no("bad");
  const file = readDevices();
  const device = file.devices.find((d) => d.id === p.kid);
  if (!device) return no(file.removed?.some((r) => r.id === p.kid) ? "removed" : "unknown");
  if (!(await verifySignature(device.key, sig))) return no("bad");
  if (p.board !== expected.board || !expected.targets.includes(p.target)) return no("elsewhere");
  if (expected.asked !== undefined && p.about !== (await sha256(expected.asked))) return no("asked");
  if (p.text !== (await sha256(signedText(expected.text)))) return no(expected.redacted ? "redacted" : "changed");
  // What changes what the words mean is signed with them: the same, or none on both.
  if ((p.mode ?? "") !== (expected.mode ?? "") || (p.replyTo ?? "") !== (expected.replyTo ?? "") || (p.step ?? "") !== (expected.step ?? "")) return no("changed");
  const signedFiles = (p.files ?? []).map((f) => f.split(":").slice(0, 2).join(":"));
  const files = (expected.files ?? []).map((f) => fileRef({ id: f.id, size: f.size }));
  if (signedFiles.length !== files.length || signedFiles.some((f, i) => f !== files[i])) return no("changed");
  if (!Number.isFinite(expected.at) || Math.abs(expected.at - p.at) > SKEW_MS) return no("stale");
  if (expected.live !== undefined && (expected.live - p.at > LIVE_MAX_AGE_MS || p.at - expected.live > SKEW_MS)) return no("old");
  if (replayed(p.nonce, expected.id)) return no("replayed");
  keepFileHashes((p.files ?? []).flatMap((f) => {
    const [id, , hash] = f.split(":");
    return id && hash ? [[id, hash] as [string, string]] : [];
  }));
  return { ok: true, device: device.name };
}

/** A verdict as the texts read it (text.ts Check): the device's name, or the mark. */
export const checkOf = (v: Verdict): Check => (v.ok ? { signed: v.device } : { unverified: unverified(v.why) });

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
export type QuotedStep = { type: string; data: Record<string, unknown> };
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
      if (verdict.ok && typeof carried?.text === "string" && signedText(carried.text) !== signedText(m.text)) return { verdict: no("changed") };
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
    step.type === "user.approve" ? pieces.some((p) => said === (isYes(p) ? "Approved" : approvalNote(p)) || said === approvalNote(p)) : step.type === "user.choose" ? pieces.some((p) => chosen(p, step.data.options) === said) : pieces.includes(said);
  return echoes ? verdict : no("unsigned");
}

/** A step's signed answer as the board keeps it (`data.signed`): each answer given on it, with its signature. */
export type SignedAnswer = { text: string; at: string; sig: Signature };
export function signedAnswers(data: unknown): SignedAnswer[] {
  const list = (data as { signed?: unknown } | undefined)?.signed;
  if (!Array.isArray(list)) return [];
  return list.flatMap((e) => {
    const x = e as { text?: unknown; at?: unknown; sig?: unknown };
    const sig = signatureOf(x?.sig);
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
    if (typeof answer === "string" && signedText(answer) !== words) return { verdict: no("changed") };
  }
  // What the board made of the words is what the agent reads (the outcome's note): it is what they say, or there is none.
  const note = step.outcome?.note;
  if (step.type === "user.approve") {
    const said = step.state === "doing" || step.outcome?.kind === "done";
    if (isYes(words) !== said) return { verdict: no("changed") };
    if (note !== undefined && note !== approvalNote(words)) return { verdict: no("changed") };
  }
  if (step.type === "user.choose" && note !== undefined && note !== chosen(words, step.data.options)) return { verdict: no("changed") };
  return { verdict: first!, words };
}

/** Whether an approval's words say yes (engine.ts #answerOf). */
export const isYes = (text: string) => /^(approve|approved|yes|ok|send)\b/i.test(text.trim());
/** The words after an approval's yes or no ("approve: after 5pm" → "after 5pm"). */
export const approvalReason = (text: string) => text.trim().replace(/^[a-z]+[\s:,.-]*/i, "").slice(0, 4000);
/** An approval's outcome note as the board writes it from the words (engine.ts #answerOf): Approved or Rejected, and the rest. */
const approvalNote = (text: string) => {
  const reason = approvalReason(text);
  return `${isYes(text) ? "Approved" : "Rejected"}${reason ? `: ${reason}` : ""}`.slice(0, 4000);
};
/** A choice's words as the board writes its outcome note (engine.ts #answerOf): each option by its label, any other words as they are. */
function chosen(text: string, raw: unknown): string {
  const options = (Array.isArray(raw) ? raw : []) as { id?: unknown; label?: unknown }[];
  const find = (x: string) => options.find((o) => o.id === x) ?? options.find((o) => typeof o.id === "string" && typeof o.label === "string" && (o.id.toLowerCase() === x.toLowerCase() || o.label.toLowerCase() === x.toLowerCase()));
  const t = text.trim();
  const parts = find(t) ? [t] : t.split(/[\n,]+/).map((x) => x.trim()).filter(Boolean);
  const picked = [...new Set(parts.flatMap((x) => (find(x) ? [find(x)!.label as string] : [])))];
  return [...picked, ...parts.filter((x) => !find(x))].join(", ").slice(0, 4000);
}
