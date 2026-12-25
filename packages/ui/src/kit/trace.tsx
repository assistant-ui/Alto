// What an assistant did on the way to its answer, line by line: its thinking, the tools it used, what it read. After shadcn's
// Trace. For how long each step took beside the others, `TraceWaterfall`.
import { ArrowUpRight01Icon } from "@hugeicons/core-free-icons";
import { useId, useState, type ReactNode } from "react";
import { cx } from "./index";
import { Icon, type AnyIcon } from "./icons";
import { Fold } from "./fold";
import { ShimmerText } from "./shimmer-text";

export const Trace = ({ className, children }: { className?: string; children: ReactNode }) => <div className={cx("trace", className)}>{children}</div>;

/**
 * One step. Its `title` is a sentence that also says how it went: "Ran the tests", "Running the tests", "Couldn't run the
 * tests". `note`: a count or a time. With children it opens into them: words, a `pre`, or a `Trace` of smaller steps. With
 * `href` it is a link, with `onClick` a button. `open` and `onOpenChange` open it from outside, such as while it runs.
 */
export function TraceStep({ icon, title, note, status, href, onClick, open, defaultOpen = false, onOpenChange, children }: {
  icon?: AnyIcon;
  title: string;
  note?: ReactNode;
  status?: "running" | "failed" | "waiting";
  href?: string;
  onClick?: () => void;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const [own, setOwn] = useState(defaultOpen);
  const shown = open ?? own;
  const id = useId();
  const look = { className: "trace-step", "data-status": status };
  const line = (
    <>
      {icon && <Icon name={icon} />}
      {status === "running" ? <ShimmerText className="trace-title">{title}</ShimmerText> : <span className="trace-title">{title}</span>}
      {note != null && <small>{note}</small>}
    </>
  );
  if (href)
    return (
      <a {...look} href={href} target="_blank" rel="noreferrer">
        {line}
        <span className="sr-only">(opens in a new tab)</span>
        <Icon name={ArrowUpRight01Icon} size={14} />
      </a>
    );
  if (!children)
    return onClick ? (
      <button type="button" {...look} onClick={onClick}>
        {line}
        <Icon name="chevron-right" size={14} />
      </button>
    ) : (
      <div {...look}>{line}</div>
    );
  return (
    <div>
      <button
        type="button"
        {...look}
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => {
          setOwn(!shown);
          onOpenChange?.(!shown);
        }}
      >
        {line}
        <Icon name="chevron-right" size={14} />
      </button>
      <Fold id={id} open={shown}>
        <div className="trace-inside">{children}</div>
      </Fold>
    </div>
  );
}
