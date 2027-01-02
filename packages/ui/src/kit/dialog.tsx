import { alertDialog } from "@ui-sdk/core/alert-dialog";
import { dialog } from "@ui-sdk/core/dialog";
import { AlertDialog, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@ui-sdk/react/alert-dialog";
import { Dialog as DialogRoot, DialogBackdrop, DialogContent, DialogDescription, DialogTitle } from "@ui-sdk/react/dialog";
import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ScrollFade } from "./scroll-fade";
import { IconButton } from "./icon-button";

// Their rules, before there is a page (tip.tsx).
for (const kind of [alertDialog, dialog]) kind({ id: "", open: false }).destroy();

/** Finds Dialog, Confirm, a panel's sheet and the host of an SDK sheet whose dialog is inside a shadow root. Popovers aren't among them. */
export const MODAL = '[aria-modal="true"], [data-alto-sheet]';

/**
 * A few things to fill in or look at, over the page. Escape, its Close and a press beside it close it, unless `onOpenChange`
 * doesn't. `foot`: its buttons, the main one last. For a question before something is gone, use `Confirm`.
 */
export function Dialog({ open, onOpenChange, title, about, foot, width = 400, refocus, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; about?: ReactNode; foot?: ReactNode; width?: number; refocus?: () => HTMLElement | null; children?: ReactNode }) {
  return (
    <DialogRoot open={open} onOpenChange={(next) => onOpenChange(next)}>
      <DialogBackdrop className="confirm-scrim" />
      <DialogContent className="dialog" style={{ "--width": `${width}px` } as CSSProperties} finalFocus={refocus}>
        <div className="dialog-head">
          <DialogTitle>{title}</DialogTitle>
          {about && <DialogDescription>{about}</DialogDescription>}
        </div>
        {children && <ScrollFade className="dialog-body">{children}</ScrollFade>}
        {foot && <div className="dialog-foot">{foot}</div>}
        {/* Last, so the focus starts on what there is to do. */}
        <IconButton icon="close" label="Close" className="dialog-close" onClick={() => onOpenChange(false)} />
      </DialogContent>
    </DialogRoot>
  );
}

/**
 * The question before something is gone, or, `harmless`, before something else worth a word. `action` names what is done, as
 * its button says it; it closes once that is, with its last words on it. `about`: what it asks about. `onAction` gets that as
 * it was when the question opened: what somebody adds meanwhile isn't in it.
 */
export function Confirm<T>({ open, onOpenChange, refocus, about, ...words }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; action: string; harmless?: boolean; refocus?: () => HTMLElement | null; children: ReactNode } & ({ about: T; onAction: (about: T) => unknown } | { about?: undefined; onAction: () => unknown })) {
  const [asked, setAsked] = useState({ open, about });
  if (open !== asked.open) setAsked({ open, about: open ? about : asked.about });
  const last = useRef(words);
  useLayoutEffect(() => {
    if (open) last.current = words;
  });
  const { title, action, harmless, onAction, children } = open ? words : last.current;
  return (
    <AlertDialog open={open} onOpenChange={(next) => onOpenChange(next)}>
      <AlertDialogBackdrop className="confirm-scrim" />
      <AlertDialogContent className="confirm" finalFocus={refocus}>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{children}</AlertDialogDescription>
        <div>
          <AlertDialogClose className="outline-btn">Cancel</AlertDialogClose>
          <AlertDialogClose className={harmless ? "solid-btn" : "solid-btn is-danger"} action={async () => void (await onAction(asked.about as T))}>
            {action}
          </AlertDialogClose>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
