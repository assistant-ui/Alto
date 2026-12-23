import { Alert02Icon, AlertCircleIcon, CheckmarkCircle02Icon, InformationCircleIcon } from "@hugeicons/core-free-icons";
import { useEffect, useState, type ReactNode } from "react";
import { cx, IconButton } from "./index";
import { Icon, type AnyIcon } from "./icons";
import { Fold } from "./fold";

const ICONS = { info: InformationCircleIcon, good: CheckmarkCircle02Icon, warning: Alert02Icon, problem: AlertCircleIcon };

/**
 * Something to know, in the page beside what it is about, for as long as it is true. `problem` is read out at once. What
 * just happened and soon goes is a message (`Toasts`); a question is `Confirm`.
 */
export function Notice({ tone, icon = ICONS[tone ?? "info"], title, action, onClose, children }: { tone?: "info" | "good" | "warning" | "problem"; icon?: AnyIcon; title: string; action?: { label: string; run: () => void }; onClose?: () => void; children?: ReactNode }) {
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
        <button type="button" className="tb" onClick={action.run}>
          {action.label}
        </button>
      )}
      {onClose && <IconButton icon="close" label="Close" onClick={() => setClosing(true)} />}
      </div>
    </Fold>
  );
}
