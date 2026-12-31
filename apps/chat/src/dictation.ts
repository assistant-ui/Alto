// Dictation into a box of Chat's: what is said goes after what is in it, until the person types.
import { canDictate, dictate, type MayRestart } from "alto-ui/dictate";
import { useEffect, useState } from "react";
import { restartsAt, type Place } from "./over-restart";

type Field = Parameters<typeof dictate>[0]["into"];

/**
 * `into`: the field, once it is there. `at`: where the person is, for the restart the first yes to the microphone takes;
 * `mayRestart` and `answering`: the kit's dictate's. `listening` and `onDictate` are the kit's Composer's; `drop` ends it for
 * a message that goes.
 */
export function useDictation({ into, write, at, mayRestart, answering, onProblem }: { into: () => Field; write: (text: string) => void; at: () => Place; mayRestart: MayRestart; answering: () => boolean; onProblem: (problem: string) => void }) {
  const [hearing, setHearing] = useState<{ stop(): void; drop(): void }>();
  const speak = () => {
    setHearing(
      dictate({
        into: into(),
        write,
        ended: (problem) => {
          setHearing(undefined);
          if (problem) onProblem(problem);
        },
        mayRestart,
        answering,
        onRestart: () => restartsAt(at()),
      }),
    );
  };
  useEffect(() => () => hearing?.stop(), [hearing]);
  /** For how long. */
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!hearing) return;
    setSeconds(0);
    const next = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(next);
  }, [hearing]);
  return { listening: hearing && { seconds }, onDictate: canDictate ? () => (hearing ? hearing.stop() : speak()) : undefined, drop: () => hearing?.drop() };
}
