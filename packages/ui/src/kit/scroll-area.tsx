import { ScrollArea as Root, ScrollAreaContent, ScrollAreaCorner, ScrollAreaScrollbar, ScrollAreaThumb, ScrollAreaViewport } from "@ui-sdk/react/scroll-area";
import type { ReactNode } from "react";
import "./scroll-area.css";

/** What scrolls in a place of its own, `height` or at most `maxHeight` tall: it fades at an edge while there is more past it, and has every scroll bar's look, over it so that it takes no room. `scroll`: which way. `stickToEnd`: it stays at its end while more comes, until somebody scrolls back. */
export function ScrollArea({ label, scroll = "y", height, maxHeight, width, stickToEnd, children }: { label: string; scroll?: "x" | "y" | "both"; height?: number | string; maxHeight?: number | string; width?: number | string; stickToEnd?: boolean; children: ReactNode }) {
  return (
    <Root className="scroll-area" type="hover" stickToEnd={stickToEnd} style={{ width, height, maxHeight }}>
      <ScrollAreaViewport className="scroll-area-view" role="region" aria-label={label}>
        <ScrollAreaContent>{children}</ScrollAreaContent>
      </ScrollAreaViewport>
      {scroll !== "x" && (
        <ScrollAreaScrollbar className="scroll-area-bar" orientation="vertical">
          <ScrollAreaThumb />
        </ScrollAreaScrollbar>
      )}
      {scroll !== "y" && (
        <ScrollAreaScrollbar className="scroll-area-bar" orientation="horizontal">
          <ScrollAreaThumb />
        </ScrollAreaScrollbar>
      )}
      {scroll === "both" && <ScrollAreaCorner />}
    </Root>
  );
}
