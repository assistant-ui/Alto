import { useEffect, useRef, useState } from "react";
import { within } from "./within";

/** What there is to show: `now`, made by the page itself, or what a worker is asked, and what the page makes of its answer as it comes. */
export type Job<Made> = { now: Made | undefined } | { ask: unknown; made: (answer: never) => Made | undefined };

/**
 * What `job` comes to, which is the same object for as long as nothing else is asked; none without one. What the worker
 * `start` makes answers takes a while (within.ts): until then what was there last stays, so a page that goes to another
 * document gives the part a `key`. Jobs that come faster than they are done (words as they are written) don't stop the one
 * under way: after it comes the newest.
 */
export function useWithin<Made>(start: () => Worker, job: Job<Made> | undefined): { made?: Made; working: boolean } {
  const [got, setGot] = useState<{ job?: Job<Made>; made?: Made }>({});
  const last = useRef<Made>(undefined);
  const run = useRef<{ stop: () => void; next?: Job<Made> }>(undefined);
  const stop = () => {
    run.current?.stop();
    run.current = undefined;
  };
  useEffect(() => {
    if (!job || "now" in job) {
      stop();
      last.current = job?.now;
      return;
    }
    if (run.current) run.current.next = job;
    else begin(job);
  }, [job]);
  useEffect(() => stop, []);

  function begin(job: Job<Made>) {
    if ("now" in job) return;
    const mine: NonNullable<typeof run.current> = {
      stop: within<never>(start, job.ask, (answer, started) => {
        let made: Made | undefined;
        try {
          made = answer === undefined ? undefined : job.made(answer);
        } catch {
          // Nothing can be made of it: as if there were no answer.
        }
        const { next } = mine;
        // Nothing came of this one, but another is there: what was shown stays till that is done. Not where no worker
        // starts: it would stand for long beside words that went on without it.
        if (made !== undefined || !next || !started) last.current = made;
        run.current = undefined;
        setGot({ job, made });
        if (next) begin(next);
      }),
    };
    run.current = mine;
  }
  if (!job) return { working: false };
  if ("now" in job) return { made: job.now, working: false };
  return got.job === job ? { made: got.made, working: false } : { made: last.current, working: true };
}
