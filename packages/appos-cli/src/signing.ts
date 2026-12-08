// A copy of assistant-ui/board packages/cli/src/signing.ts at fbdb7adb96698176cae67d300a1471da595e2ed3: change it there, then pnpm sync:board.
/**
 * Signed owner messages (AUI-465): what a device signs and how a signature is checked. Pure WebCrypto, no Node: the
 * board's page signs with it (apps/board/src/ui/device-key.ts) and this CLI checks with it (trust.ts), so both read the
 * same bytes the same way. The board in between only stores a signature and hands it back; it never checks one, and
 * nothing it says makes one good.
 *
 * A device is a browser the owner writes from: an ECDSA P-256 key pair it made itself, its private key not extractable.
 * Its id is the SHA-256 of its public key (raw, uncompressed), in base64url; its pairing code is the first 60 bits of
 * that in Crockford base32, `XXXX-XXXX-XXXX`, what its owner types into `board pair` (trust.ts). Sixty bits so a board
 * that wanted its own key paired in place of the device's can't make one with the same code (40 bits it could, in hours).
 *
 * A signature is `{ p, s }`: `p` the payload exactly as signed (JSON text, so nothing has to be put back in a canonical
 * order), `s` the signature over its UTF-8 bytes (IEEE P1363, r ‖ s, as WebCrypto gives it), base64url. The payload:
 *
 *   { v: 1, kid, board, target, text, files?, at, nonce }
 *
 * - `kid`: the device's id. `board`: the board's prefix, or `workspace` for a session's message. `target`: where the
 *   words went: a task's key (`AUI-12`), a step's answer (`AUI-12#s_abc`), a session's thread (`SESSION:<id>`, or
 *   `SESSION`, the one open, when the page didn't know its id yet).
 * - `text`: the SHA-256 of the words as the board keeps them (signedText: the board cuts trailing whitespace and leading
 *   blank lines), base64url. `files`: each file on it, `<id>:<size>` or `<id>:<size>:<sha256>` when the page hashed it.
 * - `at`: when it was signed (ms). `nonce`: 16 random bytes, base64url: the same signature on two messages is a replay.
 * - What changes what the words mean, when the message has it: `mode` (Listen, Suggest, Build), `replyTo` (the message
 *   it answers), `step` (the step it quotes). An answer's `about`: the SHA-256 of what its step asked (askedOf), so an
 *   answer can't be moved onto another question. A forward's target is `<KEY>#forward:<message>:<agent>`.
 */

export type Signature = { p: string; s: string };
export type Signed = { v: 1; kid: string; board: string; target: string; text: string; files?: string[]; at: number; nonce: string; mode?: string; replyTo?: string; step?: string; about?: string };

/**
 * What a step asks, as the page and the CLI both read it, for an answer's `about`: an ask's question, a review's look, an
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

/** The key's algorithm, for generateKey and importKey. */
export const KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN_ALGORITHM = { name: "ECDSA", hash: "SHA-256" } as const;
/** The longest payload and signature a message carries (what the board keeps of one, and nothing longer). */
export const MAX_PAYLOAD = 4000;
export const MAX_SIGNATURE = 200;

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

/** A file as a payload names it. */
export const fileRef = (f: { id: string; size: number; sha256?: string }): string => `${f.id}:${f.size}${f.sha256 ? `:${f.sha256}` : ""}`;

/** A device's id: the SHA-256 of its raw public key, base64url. */
export const deviceId = (publicKey: Uint8Array): Promise<string> => sha256(publicKey);

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** How many characters of the id's base32 a pairing code has (5 bits each: 60). */
export const CODE_CHARS = 12;

/** A device's pairing code, from its id: `XXXX-XXXX-XXXX`. */
export function pairingCode(id: string): string {
  const bytes = fromB64url(id);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5 && out.length < CODE_CHARS) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
    value &= (1 << bits) - 1;
    if (out.length >= CODE_CHARS) break;
  }
  return out.match(/.{1,4}/g)!.join("-");
}

/** A code as someone typed it: any case, with or without dashes or spaces; O read as 0, I and L as 1 (Crockford). */
export function normalCode(typed: string): string | undefined {
  const chars = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (chars.length !== CODE_CHARS || [...chars].some((c) => !CROCKFORD.includes(c))) return undefined;
  return chars.match(/.{1,4}/g)!.join("-");
}

/** Signs a payload with a device's private key. */
export async function sign(privateKey: CryptoKey, payload: Omit<Signed, "v">): Promise<Signature> {
  const p = JSON.stringify({ v: 1, ...payload });
  const s = new Uint8Array(await subtle().sign(SIGN_ALGORITHM, privateKey, utf8(p)));
  return { p, s: b64url(s) };
}

/** A fresh nonce: 16 random bytes, base64url. */
export const nonce = (): string => b64url(globalThis.crypto.getRandomValues(new Uint8Array(16)));

const isText = (v: unknown, max: number): v is string => typeof v === "string" && v.length > 0 && v.length <= max;

/** A signature's shape, as anything handed one must check: undefined for anything else. */
export function signatureOf(value: unknown): Signature | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { p, s } = value as { p?: unknown; s?: unknown };
  return isText(p, MAX_PAYLOAD) && isText(s, MAX_SIGNATURE) ? { p, s } : undefined;
}

/** What a signature says it signed, or undefined when its payload isn't one. */
export function payloadOf(sig: Signature): Signed | undefined {
  let v: unknown;
  try {
    v = JSON.parse(sig.p);
  } catch {
    return undefined;
  }
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (o.v !== 1 || !isText(o.kid, 100) || !isText(o.board, 100) || !isText(o.target, 200) || !isText(o.text, 100) || !isText(o.nonce, 100)) return undefined;
  if (typeof o.at !== "number" || !Number.isFinite(o.at)) return undefined;
  if (o.files !== undefined && (!Array.isArray(o.files) || o.files.length > 20 || o.files.some((f) => !isText(f, 300)))) return undefined;
  for (const field of ["mode", "replyTo", "step", "about"] as const) if (o[field] !== undefined && !isText(o[field], 200)) return undefined;
  return o as unknown as Signed;
}

/** Whether `sig` is a good signature by the key `publicKey` (raw, base64url) over its payload. */
export async function verifySignature(publicKey: string, sig: Signature): Promise<boolean> {
  try {
    const key = await subtle().importKey("raw", fromB64url(publicKey) as Uint8Array<ArrayBuffer>, KEY_ALGORITHM, false, ["verify"]);
    return await subtle().verify(SIGN_ALGORITHM, key, fromB64url(sig.s) as Uint8Array<ArrayBuffer>, utf8(sig.p));
  } catch {
    return false;
  }
}
