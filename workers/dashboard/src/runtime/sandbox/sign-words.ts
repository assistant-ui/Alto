// A person's words, signed by the shell for the app they wrote them in (alto:sign), so their agents' computers can tell
// them from anyone else's, the cloud's included. The app names the event, the place and the words; the shell sets which
// file they are for and signs with its own key (device-key.ts), which no app gets.
//
// The shell doesn't judge the words: an app the person opened can have words signed that they never wrote, for a file of
// its own alone. So a computer takes words only for the files its person listed there, and this signs only for a while
// after they pressed something in the app, and only so often (Signs).
import { isSignature, sign, type StatewireSignature } from "@statewire/signature";
import { deviceKey } from "../../account/identity/device-key";
import type { Press } from "../../lib/first-open";

/** How long after the person's last press in the app its words are still signed: a send may wait for the network. */
const PRESS_MS = 2 * 60_000;
/** The most signed from one press: one send may carry several answers. */
const PER_PRESS = 10;
const BURST = 5;
const BURST_MS = 10_000;
/** The most the words and their place may come to, as JSON. */
const MAX_BYTES = 64 * 1024;

/** How much is signed for the person's presses in one app. */
export class Signs {
  #press: Press | undefined;
  #left = 0;
  #signed: number[] = [];

  /** Takes one signature on `press`, their last in the app's own frame (first-open.ts); false when none may be made now. */
  take(press: Press | undefined, now = performance.now()): boolean {
    if (press !== this.#press) {
      this.#press = press;
      this.#left = PER_PRESS;
    }
    this.#signed = this.#signed.filter((at) => now - at < BURST_MS);
    if (!press || now - press.last > PRESS_MS || this.#left <= 0 || this.#signed.length >= BURST) return false;
    this.#left--;
    this.#signed.push(now);
    return true;
  }
}

/** The name a file is signed for: by its id, which stays when its address changes. Nothing is fetched there. */
export const signedFile = (id: string): string | undefined => (/^[A-Za-z0-9._-]+$/.test(id) ? `https://alto-os.com/files/${id}` : undefined);

/** What a signature takes as its place (@statewire/signature); any other would throw there. */
const isPlace = (to: unknown): to is Record<string, string> => {
  if (!to || typeof to !== "object" || Array.isArray(to)) return false;
  const entries = Object.entries(to);
  return entries.length > 0 && entries.length <= 16 && entries.every(([k, v]) => k.length > 0 && k.length <= 100 && typeof v === "string" && v.length > 0 && v.length <= 500);
};

const refuse = (error: string, message: string) => ({ error, message });

/** Answers alto:sign for `file`, one of the app's own. `take`: whether one more may be made now. */
export async function signWords(asked: { event?: unknown; to?: unknown; data?: unknown }, file: string, take: () => boolean): Promise<{ signature: StatewireSignature.Signature } | { error: string; message: string }> {
  const { event } = asked;
  const aud = signedFile(file);
  if (!aud) return refuse("bad-request", "Alto can't sign for this file: its id has other characters than letters, digits, dots, dashes and underscores.");
  if (typeof event !== "string" || !/^[a-z][A-Za-z0-9._-]{0,99}$/.test(event)) return refuse("bad-request", "Name the event the words go out with.");
  // Alto's own: a start of an agent is signed with the same key.
  if (/^(session|alto)\./.test(event)) return refuse("bad-request", "Names that begin with session. or alto. are Alto's own.");
  let to: unknown;
  let data: unknown;
  try {
    // As they'll be sent: what JSON leaves out is never signed.
    const json = JSON.stringify([asked.to, asked.data]);
    if (new TextEncoder().encode(json).length > MAX_BYTES) return refuse("too-big", `Alto signs up to ${MAX_BYTES / 1024} KB at a time.`);
    [to, data] = JSON.parse(json);
  } catch {
    return refuse("bad-request", "Only what JSON can hold is signed.");
  }
  if (!isPlace(to)) return refuse("bad-request", "Say where the words belong: to, up to 16 names, each with a text of up to 500 characters.");
  const key = await deviceKey();
  if (!take()) return refuse("needs-user-gesture", "Alto signs only what the person just sent: soon after they press something in the app, and a few at a time.");
  const signature = await sign(key, { aud, event, to, data });
  return isSignature(signature) ? { signature } : refuse("bad-request", "These words and their place can't be signed.");
}
