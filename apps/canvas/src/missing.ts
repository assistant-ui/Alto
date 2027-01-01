// The pictures the file lists as missing (State.missing): an Undo can bring one back whose data it has let go of. Whichever
// page has the data sends it, again after a pause and on reconnect while the file still lists it: it may be the only one.
import { alto } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import type { Toast } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";

const NOTE = 6;
/** How long after a round in which one failed the next one goes: twice as long each time, up to the longest. */
const [AGAIN_MS, LONGEST_MS] = [2_500, 60_000];

/** `give` answers as the file does. `canGive`: the person may write to the file. A page that only looks on waits for nothing. */
export function useGiveMissing({ missing = [], dataOf, give, canGive, connected }: { missing?: string[]; dataOf: (id: string) => string | undefined; give: (id: string, data: string) => Promise<unknown>; canGive: boolean; connected: boolean }): { toast?: Toast; close: (id: number) => void } {
  /** One round at a time: "asked" when there is more to send after it. */
  const busy = useRef<"sending" | "asked">(undefined);
  /** The rounds in a row in which one failed, and why the last did. */
  const [failed, setFailed] = useState<{ times: number; error: unknown }>();
  const [round, setRound] = useState(0);
  const [closed, setClosed] = useState(false);
  const here = canGive ? missing.filter((id) => dataOf(id)) : [];
  const asked = here.join();
  useEffect(() => {
    if (!asked) return (setFailed(undefined), setClosed(false));
    if (!connected) return;
    if (busy.current) return void (busy.current = "asked");
    busy.current = "sending";
    void Promise.allSettled(here.map((id) => give(id, dataOf(id)!))).then((all) => {
      const more = busy.current === "asked";
      busy.current = undefined;
      const refused = all.find((one) => one.status === "rejected");
      setFailed((was) => refused && { times: (was?.times ?? 0) + 1, error: refused.reason });
      if (more && !refused) setRound((n) => n + 1);
    });
  }, [asked, connected, round]);
  useEffect(() => {
    if (!failed || !connected) return;
    const timer = setTimeout(() => setRound((n) => n + 1), Math.min(LONGEST_MS, AGAIN_MS * 2 ** (failed.times - 1)));
    return () => clearTimeout(timer);
  }, [failed, connected]);
  // A new build would start the page without the data.
  useEffect(() => (asked ? alto.onRestart(() => false) : undefined), [!asked]);
  return {
    toast: failed && failed.times > 1 && asked && !closed ? { id: NOTE, problem: true, text: "A picture isn't saved on the board yet. Keep this page open.", detail: errorText(failed.error) } : undefined,
    close: (id) => void (id === NOTE && setClosed(true)),
  };
}
