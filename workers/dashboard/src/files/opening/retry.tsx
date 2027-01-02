import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { outage } from "../../../../../packages/app-bundle/src/swbn/range-source";
import { PublisherUnavailableError } from "../../../../../packages/app-bundle/src/swbn/identity";
import { reconnect } from "../../platform/cloud/reconnect";
import { CloudError } from "../../platform/cloud/request";
import { Button } from "../../components/button";
import { appMessage, shareOpen } from "../../components/looks";

/** Only reads. A lost answer to a change says nothing about whether it went through. */
export const missed = (e: unknown): e is Error & { code: string } => outage(e) || e instanceof PublisherUnavailableError || (e instanceof CloudError && !e.answered && !e.lost);

/** After this many tries in a row with the browser online it may not be the line: what went wrong is said. Alto goes on trying. */
const SAY_WHY = 4;

/**
 * What a file's page does when its opening got no answer: it is tried again, with longer pauses each time, until the file
 * is there or the person leaves. `active`: a tab's pane, which waits while another is in front. `other`: what the person
 * can do instead, shown with what went wrong.
 */
export function useOpeningRetry(id: string, active?: boolean, other?: ReactNode) {
  const clock = useMemo(() => reconnect(), [id]);
  const paused = useRef(false);
  const [next, setNext] = useState<{ run: () => void; why: string }>();
  const [waiting, setWaiting] = useState(false);
  const [online, setOnline] = useState(0);
  const [slow, setSlow] = useState(false);
  const { wait, done } = useMemo(
    () => ({
      wait(run: () => void, why: string) {
        setWaiting(true);
        setOnline((n) => (navigator.onLine ? n + 1 : 0));
        setNext({ run, why });
      },
      /** It is there, or can't be. `ran`: for good, so the next time begins with the shortest pause. */
      done(ran = true) {
        if (ran) clock.reset();
        else clock.cancel();
        setNext(undefined);
        setWaiting(false);
        setOnline(0);
        setSlow(false);
      },
    }),
    [clock],
  );
  useEffect(() => {
    done();
    return clock.cancel;
  }, [clock, done]);
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), 3000);
    return () => clearTimeout(timer);
  }, [waiting]);
  const run = next?.run;
  useEffect(() => {
    if (!run) return;
    if (active === false) {
      paused.current = true;
      return;
    }
    clock.wait(run, paused.current);
    paused.current = false;
    return clock.cancel;
  }, [clock, run, active]);
  const why = online >= SAY_WHY ? next?.why : undefined;
  return { wait, done, waiting, notice: waiting && slow && <OpeningWait pane={active !== undefined} text={`${why ?? "Connection lost."} Alto is trying again.`} other={why && other} title={why && "Can't open this file yet"} retry={clock.now} /> };
}

/** `text`: what it waits for, and that it goes on by itself. */
export const OpeningWait = ({ title, text, other, retry, pane }: { title?: string; text: string; other?: ReactNode; retry: () => void; pane?: boolean }) => (
  <div className={pane ? appMessage : shareOpen} role="status">
    {title && <h2>{title}</h2>}
    <p className="text-ui text-muted-foreground">{text}</p>
    <Button className="secondary" onClick={retry}>Try again</Button>
    {other}
  </div>
);
