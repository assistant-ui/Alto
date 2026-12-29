import { useState, useEffect, useId, useRef, type ComponentPropsWithoutRef, type ReactNode, type RefObject } from "react";
import { besideDialog } from "../lib/beside-dialog";
import { focusFrame, letGo, openings } from "../runtime/sandbox/frame-focus";
import { Marked, type Names } from "./file-name";

/**
 * The shell's modal surface. A layout sets --dialog-width or its own padding. Every dialog opens the same way: it fades
 * in as it settles from a touch smaller, over a backdrop that fades in.
 */
export const dialogSurface = "dialog [--bg:var(--popover)] [--dialog-gutter:24px] [--dialog-line:var(--line)] w-[min(var(--dialog-width,520px),calc(100vw_-_32px))] max-w-none max-h-[min(720px,var(--vv-height,100dvh)_-_32px_-_var(--safe-top)_-_var(--safe-bottom))] p-[var(--dialog-gutter)] border-0 rounded-xl bg-background shadow-dialog text-ink [font:var(--text-body)_/_var(--leading-body)_var(--font-sans)] wrap-anywhere [overscroll-behavior:contain] backdrop:bg-scrim open:[animation:dialog-in_220ms_cubic-bezier(0.22,1,0.36,1)_backwards] open:backdrop:[animation:dialog-backdrop-in_220ms_ease-out_both] motion-reduce:open:[animation-duration:1ms] motion-reduce:open:backdrop:[animation-duration:1ms] max-xs:[--dialog-gutter:16px] [&_code]:text-caption [&[open]:has(>_.dialog-body)]:flex [&[open]:has(>_.dialog-body)]:flex-col [&[open]:has(>_.dialog-body)]:p-0 [&[open]:has(>_.dialog-body)]:overflow-hidden [&_:is(button,_select,_dd,_code):focus-visible]:[outline:2px_solid_var(--fg)] [&_:is(button,_select,_dd,_code):focus-visible]:outline-offset-2 [:root[data-input='touch']_&_:is(button,_select,_dd,_code):focus-visible]:outline-none";

/** A dialog's footer: its native buttons are Button's pill; a ghost one is the quiet pill, a danger one the red. */
export const dialogActions = "dialog-actions flex flex-wrap justify-end items-center gap-2 mt-5 [&>button:where(:not(.button))]:inline-flex [&>button:where(:not(.button))]:items-center [&>button:where(:not(.button))]:justify-center [&>button:where(:not(.button))]:gap-1.5 [&>button:where(:not(.button))]:min-h-8 [&>button:where(:not(.button))]:h-auto [&>button:where(:not(.button))]:py-1.5 [&>button:where(:not(.button))]:px-4 [&>button:where(:not(.button))]:border-0 [&>button:where(:not(.button))]:rounded-full [&>button:where(:not(.button))]:text-ui [&>button:where(:not(.button))]:leading-ui [&>button:where(:not(.button))]:font-book [&>button:where(:not(.button))]:bg-solid [&>button:where(:not(.button))]:text-background [&>button:where(:not(.button)):hover:not(:disabled)]:bg-foreground [&>button.danger]:bg-danger-soft [&>button.danger]:text-danger [&>button.danger:hover:not(:disabled)]:bg-[color-mix(in_srgb,var(--danger-solid)_10%,transparent)] [&>button.ghost]:bg-muted [&>button.ghost]:text-inherit [&>button.ghost:hover:not(:disabled)]:bg-muted [&>button.ghost:hover:not(:disabled)]:[box-shadow:inset_0_0_0_100vmax_var(--hover)]";

type DialogProps = Omit<ComponentPropsWithoutRef<"dialog">, "open" | "onClose" | "onClick"> & {
  ref?: RefObject<HTMLDialogElement | null>;
  onClose: () => void;
  dismissOnBackdrop?: boolean;
  /** Start keyboard navigation at the top of a long dialog. */
  focusHeading?: boolean;
  heading?: ReactNode;
  /** The names in a heading that is a string (file-name.tsx Marked). */
  names?: Names;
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
  names,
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
  // What had focus before: an app's frame, mostly. A dialog React removes while open skips the browser's own return of
  // focus, and on iOS a tap on a button in the frame doesn't focus the frame again, so the shell never saw the app's next
  // tap (a sign-in asked again after Cancel was refused as not the person's). Read as it first renders: a field in it that
  // focuses itself has the focus by the time it is shown.
  const [before] = useState(() => document.activeElement);
  useEffect(() => {
    const el = dialog.current;
    const had = openings();
    if (el && !el.open) el.showModal();
    return () => {
      const now = document.activeElement;
      // Something was opened from it: that gets the focus once it is there, not what had it before.
      if (openings() !== had) return void (now === before && letGo());
      if (!(before instanceof HTMLElement) || !before.isConnected) return;
      // An app's frame, through its window (focusFrame), also when the dialog's own close gave it back by the element.
      if (before instanceof HTMLIFrameElement) {
        if (!now || now === document.body || now === before) focusFrame(before);
      } else if (!now || now === document.body) before.focus({ preventScroll: true });
    };
  }, [dialog, before]);

  const content = (
    <>
      {heading != null && (
        <header className="dialog-header [--icon:44px] flex items-center gap-3 [&>div]:min-w-0 [&_h2]:m-0 [&_h2]:text-heading [&_h2]:leading-heading [&_h2]:font-book [&_h2]:outline-none [&_p]:mt-1 [&_p]:mx-0 [&_p]:mb-0 [&_p]:text-ui [&_p]:leading-ui [&_p]:text-muted-foreground">
          {icon}
          <div>
            <h2 id={titleId} tabIndex={focusHeading ? -1 : undefined}>
              {typeof heading === "string" ? <Marked names={names}>{heading}</Marked> : heading}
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
      className={`${dialogSurface} ${className}`.trim()}
      aria-labelledby={heading != null ? titleId : props["aria-labelledby"]}
      aria-describedby={description != null ? descriptionId : props["aria-describedby"]}
      // Its own close alone: React passes on that of a dialog opened from inside this one.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => dismissOnBackdrop && besideDialog(e) && e.currentTarget.close()}
    >
      {actions == null ? (
        content
      ) : (
        <>
          {/* A scrollable body can receive initial focus before its first button. */}
          <div className="dialog-body pt-[var(--dialog-gutter)] px-[var(--dialog-gutter)] pb-0 overflow-y-auto [overscroll-behavior:contain] focus:outline-none [&+.dialog-actions]:flex-none [&+.dialog-actions]:m-0 [&+.dialog-actions]:pt-4 [&+.dialog-actions]:px-[var(--dialog-gutter)] [&+.dialog-actions]:pb-[var(--dialog-gutter)]">{content}</div>
          <form method="dialog" className={dialogActions}>
            {actions}
          </form>
        </>
      )}
    </dialog>
  );
}
