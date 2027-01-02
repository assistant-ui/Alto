import type { ReactNode } from "react";
import { Button } from "../../components/button";
import { appMessage, shareOpen } from "../../components/looks";
import { useRetry } from "./use-retry";

export { missed } from "./use-retry";

/** useRetry, with its notice as Alto's window draws it. `other`: what the person can do instead, shown with what went wrong. */
export function useOpeningRetry(id: string, active?: boolean, other?: ReactNode) {
  const { notice: told, ...rest } = useRetry(id, active);
  return { ...rest, notice: told && <OpeningWait pane={active !== undefined} title={told.failed ? "Can't open this file yet" : undefined} text={told.text} other={told.failed && other} retry={told.retry} /> };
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
