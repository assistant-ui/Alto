import { HoverCard as Root, HoverCardContent, HoverCardTrigger } from "@ui-sdk/react/hover-card";
import { useState, type ReactElement, type ReactNode } from "react";
import { MODAL } from "./overlays/dialog";
import "./hover-card.css";

/** What a link goes to, shown to somebody who rests on it. The link still works, and since a finger never rests on one, all that is in the card is on the page it goes to too. */
export function HoverCard({ trigger, width = 256, side = "bottom", align = "center", children }: { trigger: ReactElement<{ children?: ReactNode }>; width?: number; side?: "top" | "right" | "bottom" | "left"; align?: "start" | "center" | "end"; children: ReactNode }) {
  const [link, setLink] = useState<HTMLElement | null>(null);
  return (
    <Root>
      <HoverCardTrigger ref={setLink} render={trigger}>{trigger.props.children}</HoverCardTrigger>
      {/* Out of the text the link is in, as a paragraph can't hold a card, but in the dialog it is in. */}
      <HoverCardContent container={link?.closest<HTMLElement>(MODAL) ?? link?.ownerDocument.body} className="pop hover-card" side={side} align={align} sideOffset={7} style={{ width }}>
        {children}
      </HoverCardContent>
    </Root>
  );
}
