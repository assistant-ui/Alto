// A copy of assistant-ui/board packages/cli/src/signing.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Signed owner words (AUI-465, AUI-738): what a device signs and how a signature is read. Pure WebCrypto, no Node: the
 * board's page signs with it (apps/board/src/ui/device-key.ts) and this CLI checks with it (trust.ts), so both read the
 * same bytes the same way. The board in between only stores a signature and hands it back; it never checks one, and
 * nothing it says makes one good.
 *
 * A device is a browser the owner writes from: an ECDSA P-384 key pair it made itself, its private key not extractable.
 * Its pairing code is the first 60 bits of the SHA-256 of its public key (raw, uncompressed) in Crockford base32,
 * `XXXX-XXXX-XXXX`, what its owner pairs on the agent's machine (harness-launcher's `run pair <code>`, with sudo).
 * Sixty bits so a board that wanted its own key paired in place of the device's can't make one with the same code.
 *
 * A signature is statewire's signed event (@statewire/signature): `{ data, signature }`, `data` the words as signed and
 * `signature` the device's over the JCS bytes of `{ alg, kid, aud, event, to, iat, nonce, data }`, ES384:
 *
 * - `aud`: the MCP server the words go out on, the file's own (wordsAudience): `<its URL>/api/board/mcp`, or
 *   `<its URL>/api/workspace/mcp` for a session's. Every file of an appOS host shares its origin, so a signature names
 *   the file (AUI-596): a host can't move the words to another board. `event`: `owner.words`. `to`: where the words
 *   went: `{ board, task }` (a task's
 *   conversation), `{ board, task, step }` (an answer on a step), `{ board: "workspace", session }` (a session's thread),
 *   `{ board, task, forward, agent }` (a message of that task handed to the owner's agent).
 * - `data`: the words as the board keeps them (`text`, signedText), each file on them (`files`: id, size and, when the
 *   page hashed it, its SHA-256), and what changes what they mean, when they have it: `mode` (listen, suggest, build),
 *   `replyTo` (the message they answer), `quotes` (the step they quote), `asked` (what that step, or the step answered,
 *   asked: askedOf).
 *
 * Everything an agent reads as the owner's is inside those bytes. A signature of the first format (`{ p, s }`, P-256,
 * before AUI-738) is no longer checked: its words reach the agent marked unverified.
 */
import { audienceOf, formatCode, isSignature, normalizeCode, pairingCode as codeOfKey, sign as signEvent, type StatewireSignature } from "@statewire/signature";

/** The MCP event, and the signed `event`, the owner's words go as. */
export const WORDS_EVENT = "owner.words";

/** A file on the words: its id, its size and, when the page hashed it, its SHA-256 (base64url). */
export type WordsFile = { id: string; size: number; sha256?: string };
/** The owner's words as signed: the signed event's `data`. */
export type Words = { text: string; files?: WordsFile[]; mode?: string; replyTo?: string; quotes?: string; asked?: string };
/** Where words went: the signed event's `to`. */
export type Place = { board: string; task?: string; step?: string; session?: string; forward?: string; agent?: string };
/** A signature as the board keeps it and hands it back. */
export type SignedWords = { data: Words; signature: StatewireSignature.Signature };
/** A signature of the first format (AUI-465), which this CLI no longer checks. */
export type LegacySignature = { p: string; s: string };
export type Signature = SignedWords | LegacySignature;

/**
 * What a step asks, as the page and the CLI both read it, for an answer's `asked`: an ask's question, a review's look, an
 * approval's summary, a choice's prompt with each option (`<id>: <label>`, a line each).
 */
export function askedOf(step: { type: string; data: Record<string, unknown> }): string {
  const d = step.data;
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  if (step.type === "user.approve") return s(d.summary);
  if (step.type === "user.review") return s(d.look);
  if (step.type === "user.choose") return [s(d.prompt), ...((Array.isArray(d.options) ? d.options : []) as { id?: unknown; label?: unknown }[]).map((o) => `${s(o.id)}: ${s(o.label)}`)].join("\n");
  return s(d.question);
}

/** The key's algorithm, for generateKey and importKey: ES384, the one @statewire/signature accepts. */
export const KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-384" } as const;
/** The longest signature, as JSON, the board keeps (the words are in it: up to 20 000 characters, and what a step asked). */
export const MAX_SIGNED = 64_000;

const subtle = () => globalThis.crypto.subtle;
const utf8 = (text: string) => new TextEncoder().encode(text);

export function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function fromB64url(text: string): Uint8Array {
  const base = text.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base + "=".repeat((4 - (base.length % 4)) % 4));
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

/** The SHA-256 of text (as UTF-8) or bytes, base64url. */
export async function sha256(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === "string" ? utf8(data) : data;
  return b64url(new Uint8Array(await subtle().digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)));
}

/** The words as the board keeps them (board-engine messageText): trailing whitespace and leading blank lines cut. */
export const signedText = (text: string): string => (text ?? "").replace(/\s+$/, "").replace(/^\s*\n/, "");

/** A device's id on a board (`device.register`): the SHA-256 of its raw public key, base64url. */
export const deviceId = (publicKey: Uint8Array): Promise<string> => sha256(publicKey);
/** A device's pairing code, from its public key (raw, base64url): `XXXX-XXXX-XXXX`. */
export const pairingCode = async (key: string): Promise<string> => formatCode(await codeOfKey(key));
/** A code as someone typed it: any case, with or without dashes or spaces; O read as 0, I and L as 1 (Crockford). */
export function normalCode(typed: string): string | undefined {
  const code = normalizeCode(typed);
  return code && formatCode(code);
}

/** Where `target` is (a task's key, `<KEY>#<step>`, `SESSION:<id>`, `<KEY>#forward:<message>:<agent>`) on `board`. */
export function placeOf(board: string, target: string): Place | undefined {
  const session = /^SESSION:(.+)$/.exec(target);
  if (session) return board === "workspace" ? { board, session: session[1]! } : undefined;
  const forward = /^([^#]+)#forward:([^:]+):(.+)$/.exec(target);
  if (forward) return { board, task: forward[1]!, forward: forward[2]!, agent: forward[3]! };
  const step = /^([^#]+)#(.+)$/.exec(target);
  if (step) return { board, task: step[1]!, step: step[2]! };
  return target ? { board, task: target } : undefined;
}
/** Whether a signature's `to` is exactly `place`: the same names, each the same. */
export function samePlace(to: Readonly<Record<string, string>>, place: Place): boolean {
  const want = Object.entries(place).filter(([, v]) => v !== undefined);
  return Object.keys(to).length === want.length && want.every(([k, v]) => to[k] === v);
}

/**
 * What `board`'s words are signed for: the MCP server of its file at `file` (its CLI URL, what `board attach` keeps), the
 * board's or, for a session's (`workspace`), the workspace's. Throws unless `file` is an http(s) URL.
 */
export const wordsAudience = (file: string, board: string): string => audienceOf(`${file.replace(/\/$/, "")}/api/${board === "workspace" ? "workspace" : "board"}/mcp`);

/** Signs `words` for `target` on `board`, the file at `file` (its CLI URL), with a device's key pair. */
export async function signWords(pair: CryptoKeyPair, o: { file: string; board: string; target: string; words: Words }): Promise<SignedWords> {
  const to = placeOf(o.board, o.target);
  if (!to) throw new TypeError(`no place for ${o.target} on ${o.board}`);
  const data = JSON.parse(JSON.stringify(o.words)) as Words;
  const signature = await signEvent(pair, { aud: wordsAudience(o.file, o.board), event: WORDS_EVENT, to: to as Record<string, string>, data });
  return { data, signature };
}

const isText = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.length >= min && v.length <= max;
const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const only = (o: Record<string, unknown>, keys: readonly string[]) => Object.keys(o).every((k) => keys.includes(k));

const WORDS_KEYS = ["text", "files", "mode", "replyTo", "quotes", "asked"] as const;
const FILE_KEYS = ["id", "size", "sha256"] as const;
function isWords(v: unknown): v is Words {
  if (!isPlain(v) || !only(v, WORDS_KEYS) || !isText(v.text, 20_000, 0)) return false;
  if (v.files !== undefined && (!Array.isArray(v.files) || v.files.length > 20 || !v.files.every((f) => isPlain(f) && only(f, FILE_KEYS) && isText(f.id, 200) && Number.isSafeInteger(f.size) && (f.size as number) >= 0 && (f.sha256 === undefined || isText(f.sha256, 100))))) return false;
  for (const k of ["mode", "replyTo", "quotes"] as const) if (v[k] !== undefined && !isText(v[k], 200)) return false;
  return v.asked === undefined || isText(v.asked, 40_000, 0);
}

/** A signature as the board kept it, in the format this CLI checks; undefined for anything else. */
export function signedWordsOf(value: unknown): SignedWords | undefined {
  if (!isPlain(value) || !only(value, ["data", "signature"]) || !isWords(value.data) || !isSignature(value.signature)) return undefined;
  return { data: value.data, signature: value.signature };
}
/** Whether `value` is a signature of the first format (`{ p, s }`). */
export const isLegacy = (value: unknown): value is LegacySignature => isPlain(value) && typeof value.p === "string" && typeof value.s === "string";
