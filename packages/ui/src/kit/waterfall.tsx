import { useId, useState } from "react";
import { cx } from "./cx";
import { Icon } from "./icons";
import { Fold } from "./fold";
import "./waterfall.css";

export interface WaterfallSpan {
  id: string;
  name: string;
  /** How far in it is: 0 for the run, 1 for what the run did. */
  depth?: number;
  /** In milliseconds from the start of the run. */
  start: number;
  duration: number;
  status?: "running" | "done" | "failed";
  /** What a press on it shows. */
  detail?: { label: string; value: string }[];
}

/** In the unit that keeps it short: 840ms, 1.8s, 2m 05s, 1h 04m. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 59_950) return `${(ms / 1000).toFixed(1)}s`;
  const seconds = Math.round(ms / 1000);
  const two = (n: number) => String(n).padStart(2, "0");
  return seconds < 3600 ? `${Math.floor(seconds / 60)}m ${two(seconds % 60)}s` : `${Math.floor(seconds / 3600)}h ${two(Math.floor((seconds % 3600) / 60))}m`;
}

const SAYS = { running: "still running", done: "done", failed: "failed" };

function Span({ span, total }: { span: WaterfallSpan; total: number }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { name, depth = 0, start, duration, status = "done", detail } = span;
  const from = Math.min(98.5, (start / total) * 100);
  const row = (
    <>
      <span className="waterfall-name" style={{ paddingInlineStart: depth * 12 }}>
        <span>{name}</span>
        {detail && <Icon name="chevron-right" size={12} />}
      </span>
      <span className="waterfall-line" role="img" aria-label={`${SAYS[status]}, starts at ${formatDuration(start)}`}>
        {/* One too short to see is still a sliver. */}
        <i data-status={status} style={{ insetInlineStart: `${from}%`, width: `${Math.min(100 - from, Math.max(1.5, (duration / total) * 100))}%` }} />
      </span>
      <span className="waterfall-time">{formatDuration(duration)}</span>
    </>
  );
  return (
    <li>
      {detail ? (
        <button type="button" className="waterfall-row" aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
          {row}
        </button>
      ) : (
        <div className="waterfall-row">{row}</div>
      )}
      {detail && (
        <Fold id={id} open={open}>
          <dl className="waterfall-detail" style={{ marginInlineStart: depth * 12 }}>
            {detail.map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
        </Fold>
      )}
    </li>
  );
}

/** What a run did, on one line of time: a row for each step, in the order given. `total`: how long it all took, or has so far. */
export function TraceWaterfall({ title = "Trace", spans, total = Math.max(1, ...spans.map((span) => span.start + span.duration)), className }: { title?: string; spans: WaterfallSpan[]; total?: number; className?: string }) {
  return (
    <section className={cx("waterfall", className)} aria-label={title}>
      <header>
        <h3>{title}</h3>
        <span className="waterfall-time">{formatDuration(total)}</span>
      </header>
      {spans.length ? (
        <ol>
          {spans.map((span) => (
            <Span key={span.id} span={span} total={Math.max(1, total)} />
          ))}
        </ol>
      ) : (
        <p>Nothing has run yet.</p>
      )}
    </section>
  );
}
