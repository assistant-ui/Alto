import { copyText } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { showMarks } from "alto-ui/hidden-marks";
import { eachPerson, redraw, setStatus } from "./state";

let statusTimer: ReturnType<typeof setTimeout> | undefined;

export function say(text: string, ms = 2400) {
  setStatus(showMarks(text));
  redraw();
  clearTimeout(statusTimer);
  if (ms) statusTimer = setTimeout(() => (setStatus(""), redraw()), ms);
}
/** An error stays until the next note: the server's words say what to do, and take more than a glance. */
export const fail = (e: unknown) => say(errorText(e), 0);

const asked = new Map<string, number>();
eachPerson(() => asked.clear());
/**
 * Says what is waited for, till `answered` is called. Undefined, and nothing said, while `what` is waited for already:
 * pressed again, it isn't sent twice. That request isn't given up on, but after 20 seconds another may be sent.
 */
export function waitFor(what: string, text: string): (() => void) | undefined {
  const at = Date.now();
  if (at - (asked.get(what) ?? 0) < 20_000) return;
  asked.set(what, at);
  say(text, 0);
  // A late answer leaves the one sent since waiting.
  return () => void (asked.get(what) === at && asked.delete(what));
}

export async function copy(text: string, what: string) {
  try {
    await copyText(text);
    say(`Copied the ${what}.`);
  } catch {
    say(`Select the ${what} and copy it.`);
  }
}
