/** What an inbox says, as it may be printed: as text, never as terminal control. */
import { clip } from "./text.ts";

// Escape sequences: CSI (ESC [ … final byte), OSC (ESC ] … BEL or ESC \), DCS, SOS, PM and APC strings (ESC P, X, ^
// or _ … ESC \), and the two-character ones. Then what is left of control characters: C0 but tab and newline, DEL,
// and C1 (U+0080 to U+009F, among them the one-character CSI).
const ESCAPES = /\x1b(?:\[[0-?]*[ -/]*[@-~]?|\][^\x07\x1b]*(?:\x07|\x1b\\)?|[PX^_][^\x1b]*(?:\x1b\\)?|[ -/]*[0-~]?)/g;
const CONTROLS = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** Text from the inbox as it may be printed: no escape sequences, no control characters but tab and newline. */
export const printable = (text: string): string => text.replace(ESCAPES, "").replace(CONTROLS, "");

/** A connection refused on several addresses can have a code but no cause message. */
export function causeMessage(cause: NodeJS.ErrnoException | undefined, fallback = "") {
  return cause?.message || cause?.code || fallback;
}

/** Node's fetch often says only "fetch failed" and leaves the reason in the cause. */
export function fetchMessage(error: unknown) {
  if (!(error instanceof Error)) return String(error);
  return causeMessage(error.cause as NodeJS.ErrnoException | undefined, error.message);
}

/** What a refusal or an error says, on one line, so that it reads as one thing said. Long enough for the inbox's longest. */
export const saidLine = (text: string, max = 600): string => printable(clip(text, max));
