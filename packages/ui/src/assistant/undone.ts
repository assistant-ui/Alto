// Alto's assistant hears that the person pressed Undo or Redo since it last read a file it changed: else it goes on saying what it did.
import type { Offer } from "../../../sdk/src/experimental-assistant";

/**
 * Offers what `made` makes (`offer`: alto.experimental.assistant.offer), whose tools say when they `wrote`, and when they gave
 * all there is to `read`, which answers whether there was an Undo to tell of. `undid`: the person pressed Undo or Redo.
 * Made anew it has forgotten what was written: keep it for as long as the file is open.
 */
export function offerUndone(offer: (what: Offer) => () => void, made: (tools: { wrote(): void; read(): boolean }) => Offer): { undid(): void; stop(): void } {
  let [wrote, undone] = [false, false];
  let stop: () => void;
  const say = (now: boolean) => {
    if (undone === now) return;
    undone = now;
    stop = offer({ ...what, undone });
  };
  const what = made({
    wrote: () => void (wrote = true),
    read() {
      const was = undone;
      say(false);
      return was;
    },
  });
  stop = offer(what);
  return { undid: () => wrote && say(true), stop: () => stop() };
}
