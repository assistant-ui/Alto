import { agoShort } from "alto-ui/ago";
import type { CSSProperties } from "react";
import type { Envelope } from "../../shared/collection";

const DAY = 86400_000;
const left = (ms: number) => (Math.abs(ms) < DAY ? `${Math.max(1, Math.round(Math.abs(ms) / 3600_000))}h` : `${Math.round(Math.abs(ms) / DAY)}d`);

/** How long it has waited, or with a day to be done by how much of that time is gone: a bar that goes from green to red. */
export function Time({ of: { waits, updated } }: { of: Envelope }) {
  if (!waits?.due) return <time>{agoShort(waits?.since ?? updated)}</time>;
  const now = Date.now();
  const gone = Math.min(1, Math.max(0, (now - waits.since) / (waits.due - waits.since)));
  return (
    <time>
      {left(waits.due - now)} {now < waits.due ? "left" : "late"}
      <i className="due" style={{ "--gone": `${Math.max(6, gone * 100)}%` } as CSSProperties} />
    </time>
  );
}
