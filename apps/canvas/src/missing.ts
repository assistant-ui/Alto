// The pictures the file lists as missing (State.missing): an Undo can bring one back whose data it has let go of. Whichever
// page has the data sends it, again after a pause and on reconnect while the file still lists it: it may be the only one.
import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import type { Toast } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";

const NOTE = 6;
/** How long after a send that failed the next one goes: twice as long each time, up to the longest. */
const [AGAIN_MS, LONGEST_MS] = [2_500, 60_000];

/** `give` answers as the file does. `ready`: the person may write to the file, and it is connected. */
export function useGiveMissing({ missing = [], dataOf, give, ready }: { missing?: string[]; dataOf: (id: string) => string | undefined; give: (id: string, data: string) => Promise<unknown>; ready: boolean }): { toast?: Toast; close: (id: number) => void } {
  const sending = useRef(new Set<string>());
  const [failed, setFailed] = useState<{ times: number; error: unknown }>();
  const [round, setRound] = useState(0);
  const [closed, setClosed] = useState(false);
  const here = missing.filter((id) => dataOf(id));
  const asked = here.join();
  useEffect(() => {
    if (!asked) return (setFailed(undefined), setClosed(false));
    if (!ready) return;
    for (const id of here) {
      if (sending.current.has(id)) continue;
      sending.current.add(id);
      give(id, dataOf(id)!)
        .catch((error: unknown) => setFailed((was) => ({ times: (was?.times ?? 0) + 1, error })))
        .finally(() => sending.current.delete(id));
    }
  }, [asked, ready, round]);
  useEffect(() => {
    if (!failed || !ready) return;
    const timer = setTimeout(() => setRound((n) => n + 1), Math.min(LONGEST_MS, AGAIN_MS * 2 ** (failed.times - 1)));
    return () => clearTimeout(timer);
  }, [failed, ready]);
  // A new build would start the page without the data.
  useEffect(() => (asked ? alto.onRestart(() => false) : undefined), [!asked]);
  return {
    toast: failed && failed.times > 1 && asked && !closed ? { id: NOTE, problem: true, text: "A picture isn't saved on the board yet. Keep this page open.", detail: errorText(failed.error) } : undefined,
    close: (id) => void (id === NOTE && setClosed(true)),
  };
}
