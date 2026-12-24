import { useId, useState, type ReactNode } from "react";
import { ShimmerText } from "alto-ui/kit/shimmer-text";
import { Icon, type IconName } from "./Icon";

const traceStep = "trace-step flex items-center gap-2 w-fit max-w-full h-auto p-0 border-0 rounded-sm [background:none] text-ink-subtle [font-family:inherit] text-[length:inherit] [font-weight:inherit] [font-style:inherit] leading-[20px] [transition:color_80ms_ease-out] data-[status=failed]:text-danger [&.trace-step]:data-[status=waiting]:text-placeholder [&>svg]:flex-none motion-reduce:[&>svg]:[transition:none]!";

const traceTitle = "trace-title [.trace-step>&~svg]:-ms-1 [.trace-step>&~svg]:[transition:rotate_200ms_cubic-bezier(0.4,0,0.2,1)] [.trace-step[aria-expanded='true']>&~svg]:[rotate:90deg] min-w-0 overflow-hidden text-ellipsis whitespace-nowrap";

/** The kit's Trace (alto-ui/kit): what an assistant did on the way to its answer, a line each. */
export const Trace = ({ children }: { children: ReactNode }) => <div className="trace grid gap-1.5 w-full min-w-0 text-start [&>*]:min-w-0">{children}</div>;

/**
 * One step. Its `title` is a sentence that also says how it went: "Wrote /index.html", "Writing /index.html", "Couldn't
 * write /index.html". With children it opens into them: words, a `pre`, or a `Trace` of smaller steps. `open` and
 * `onOpenChange` open it from outside, such as while it runs.
 */
export function TraceStep({ icon, title, status, open, onOpenChange, children }: {
  icon?: IconName;
  title: string;
  status?: "running" | "failed" | "waiting";
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}) {
  const [own, setOwn] = useState(false);
  const shown = open ?? own;
  const id = useId();
  const line = (
    <>
      {icon && <Icon name={icon} />}
      {status === "running" ? <ShimmerText className={traceTitle}>{title}</ShimmerText> : <span className={traceTitle}>{title}</span>}
    </>
  );
  if (!children) return <div className={traceStep} data-status={status}>{line}</div>;
  return (
    <div>
      <button
        type="button"
        className={`${traceStep} [&:is(:hover,_:focus-visible)]:text-ink focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2 [&[data-status='failed']:is(:hover,_:focus-visible)]:text-danger`}
        data-status={status}
        aria-expanded={shown}
        aria-controls={id}
        onClick={() => {
          setOwn(!shown);
          onOpenChange?.(!shown);
        }}
      >
        {line}
        <Icon name="arrow-right-01" size={14} />
      </button>
      <div id={id} className="fold grid grid-rows-[0fr] invisible opacity-0 [transition:grid-template-rows_220ms_cubic-bezier(0.4,0,0.2,1),opacity_160ms_ease-out,visibility_220ms] data-open:grid-rows-[1fr] data-open:visible data-open:opacity-100 [&>div]:min-h-0 [&>div]:min-w-0 [&>div]:overflow-hidden motion-reduce:[transition:none]!" data-open={shown || undefined} inert={!shown}>
        <div>
          <div className="trace-inside grid gap-1.5 mt-2 mr-0 mb-1 ml-[7px] ps-4 [border-inline-start:1px_solid_var(--line)] text-ink-secondary wrap-anywhere [&_pre]:max-h-50 [&_pre]:min-w-0 [&_pre]:m-0 [&_pre]:py-2.5 [&_pre]:px-3.5 [&_pre]:overflow-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:text-ink [&_pre]:not-italic [&_pre]:font-normal [&_pre]:text-caption [&_pre]:leading-ui [&_pre]:font-mono [&_pre]:[tab-size:2] [&_pre:focus-visible]:[outline:2px_solid_var(--ring)] [&_pre:focus-visible]:-outline-offset-2">{children}</div>
        </div>
      </div>
    </div>
  );
}
