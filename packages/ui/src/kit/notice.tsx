import { Alert02Icon, AlertCircleIcon, CheckmarkCircle02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useEffect, useState, type ReactNode } from "react";
import { cx } from "./cx";
import { Icon, type AnyIcon } from "./icons";
import { Fold } from "./fold";

const ICONS = { info: InformationCircleIcon, good: CheckmarkCircle02Icon, warning: Alert02Icon, problem: AlertCircleIcon };

/** What can be done about it, in a word or two. */
export type NoticeAction = { label: string; run: () => void };

/**
 * Something to know, in the page beside what it is about, for as long as it is true. `problem` is read out at once. What
 * just happened and soon goes is a message (`Toasts`); a question is `Confirm`. `action`: one, or two where each is a way
 * on of its own. A page without the kit draws it with alto-ui/kit/shared.css and alto-ui/kit/notice.css.
 */
export function Notice({ tone, icon = ICONS[tone ?? "info"], title, action, onClose, children }: { tone?: "info" | "good" | "warning" | "problem"; icon?: AnyIcon; title: string; action?: NoticeAction | NoticeAction[]; onClose?: () => void; children?: ReactNode }) {
  // Closed, it folds away before it goes.
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!closing || !onClose) return;
    const gone = setTimeout(onClose, 220);
    return () => clearTimeout(gone);
  }, [closing, onClose]);
  return (
    <Fold open={!closing}>
      <div className={cx("notice", tone && `is-${tone}`)} role={tone === "problem" ? "alert" : "status"}>
      <Icon name={icon} />
      <div className="notice-words">
        <p>{title}</p>
        {children && <div>{children}</div>}
      </div>
      {action && (
        <div className="notice-acts">
          {[action].flat().map(({ label, run }, i) => (
            <button key={i} type="button" className="notice-act" onClick={run}>
              {label}
            </button>
          ))}
        </div>
      )}
      {onClose && (
        <button type="button" className="notice-close" aria-label="Close" title="Close" onClick={() => setClosing(true)}>
          <Icon name="close" />
        </button>
      )}
      </div>
    </Fold>
  );
}
