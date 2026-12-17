import { useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from "react";
import { focusFrame } from "../lib/frame-focus";

type DialogProps = Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onClose" | "onClick"> & {
  ref?: RefObject<HTMLDialogElement | null>;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
  /** Start keyboard navigation at the top of a long dialog. */
  focusHeading?: boolean;
  heading?: ReactNode;
  icon?: ReactNode;
  description?: ReactNode;
  /** A pinned row of buttons. A submit button here closes the dialog. */
  actions?: ReactNode;
};

/** A mounted dialog is modal. Escape, focus restoration and method="dialog" are native.
 * Custom layouts without a heading supply their own aria-label or aria-labelledby. */
export function Dialog({
  ref,
  onClose,
  dismissOnBackdrop,
  focusHeading,
  heading,
  icon,
  description,
  actions,
  className = "",
  children,
  ...props
}: DialogProps) {
  const local = useRef<HTMLDialogElement>(null);
  const dialog = ref ?? local;
  const titleId = useId();
  const descriptionId = useId();
  useEffect(() => {
    const el = dialog.current;
    // What had focus before: an app's frame, mostly. A dialog React removes while open skips the browser's own return
    // of focus, and on iOS a tap on a button in the frame doesn't focus the frame again, so the shell never saw the
    // app's next tap (a sign-in asked again after Cancel was refused as not the person's).
    const before = document.activeElement;
    if (el && !el.open) el.showModal();
    return () => {
      const now = document.activeElement;
      if (!(before instanceof HTMLElement) || !before.isConnected) return;
      // An app's frame, through its window (focusFrame), also when the dialog's own close gave it back by the element.
      if (before instanceof HTMLIFrameElement) {
        if (!now || now === document.body || now === before) focusFrame(before);
      } else if (!now || now === document.body) before.focus({ preventScroll: true });
    };
  }, [dialog]);

  const content = (
    <>
      {heading != null && (
        <header className="dialog-header">
          {icon}
          <div>
            <h2 id={titleId} tabIndex={focusHeading ? -1 : undefined}>
              {heading}
            </h2>
            {description != null && <div id={descriptionId}>{description}</div>}
          </div>
        </header>
      )}
      {children}
    </>
  );
  return (
    <dialog
      {...props}
      ref={dialog}
      className={`dialog ${className}`.trim()}
      aria-labelledby={heading != null ? titleId : props["aria-labelledby"]}
      aria-describedby={description != null ? descriptionId : props["aria-describedby"]}
      onClose={onClose}
      onClick={(e) => {
        if (!dismissOnBackdrop || e.target !== e.currentTarget) return;
        // The native backdrop and the dialog's own padding both target the dialog.
        const { left, right, top, bottom } = e.currentTarget.getBoundingClientRect();
        if (e.clientX < left || e.clientX > right || e.clientY < top || e.clientY > bottom) e.currentTarget.close();
      }}
    >
      {actions == null ? (
        content
      ) : (
        <>
          <div className="dialog-body">{content}</div>
          <form method="dialog" className="dialog-actions">
            {actions}
          </form>
        </>
      )}
    </dialog>
  );
}
