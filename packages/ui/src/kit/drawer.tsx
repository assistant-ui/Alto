import { Drawer as Root, DrawerBackdrop, DrawerContent, DrawerDescription, DrawerTitle } from "@ui-sdk/react/drawer";
import type { CSSProperties, ReactNode } from "react";
import { IconButton } from "./controls/icon-button";
import { useNarrow } from "./overlays/panel";
import { ScrollFade } from "./scroll-fade";
import "./drawer.css";

/**
 * More than a dialog holds, over the page from its side, or `from` its foot, as it always is on a phone. A drag back to where it
 * came from closes it, and so do Escape, its Close and a press beside it. `foot`: its buttons, the main one last. `width`: how wide it is
 * from the side.
 */
export function Drawer({ open, onOpenChange, title, about, foot, from = "right", width = 360, refocus, children }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; about?: ReactNode; foot?: ReactNode; from?: "left" | "right" | "bottom"; width?: number; refocus?: () => HTMLElement | null; children: ReactNode }) {
  const side = useNarrow() ? "bottom" : from;
  return (
    <Root open={open} onOpenChange={(next) => onOpenChange(next)} side={side}>
      <DrawerBackdrop className="drawer-scrim" />
      <DrawerContent className="drawer" style={{ "--width": `${width}px` } as CSSProperties} finalFocus={refocus}>
        {side === "bottom" && <div className="drawer-grip" aria-hidden />}
        <div className="dialog-head">
          <DrawerTitle>{title}</DrawerTitle>
          {about && <DrawerDescription>{about}</DrawerDescription>}
        </div>
        <ScrollFade className="dialog-body">{children}</ScrollFade>
        {foot && <div className="dialog-foot">{foot}</div>}
        {/* Last, so the focus starts on what there is to do. */}
        <IconButton icon="close" label="Close" className="dialog-close" onClick={() => onOpenChange(false)} />
      </DrawerContent>
    </Root>
  );
}
