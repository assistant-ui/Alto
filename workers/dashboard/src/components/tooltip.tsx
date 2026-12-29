// The design system's Tooltip, on UI SDK's: the name of an icon-only control, on hover and on keyboard focus. An ink
// pill in the top layer, 6px from its control (or `offset`), above it unless `side` says otherwise; it flips and shifts to
// stay on screen. Its look and motion are the design system's.
import type { ReactElement, ReactNode } from "react";
import { Tooltip as TooltipRoot, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";

export function Tooltip({ trigger, children, shortcut, side = "top", offset = 6, delay = 400, off = false }: {
  /** The control it names: one element. */
  trigger: ReactElement;
  /** The control's name, two words at most. */
  children: ReactNode;
  /** The control's keyboard shortcut as a hint, in UI SDK's form (`mod+b`): shown in the platform's keys, not bound. */
  shortcut?: string;
  side?: "top" | "right" | "bottom" | "left";
  /** Its distance from the control, in px. */
  offset?: number;
  /** How long the pointer rests on the control before it shows, in ms. */
  delay?: number;
  /** It has no tip for now: what the control opened says its name. */
  off?: boolean;
}) {
  return (
    <TooltipRoot delay={delay} shortcut={shortcut} disabled={off}>
      <TooltipTrigger render={trigger} />
      {/* The design system's tooltip. An ink pill; with a shortcut, its keys in a chip at the end. It fades in with a
         slight growth from its control, and moves between neighbouring controls at once. */}
      <TooltipContent className="tooltip [.app-reordering_&]:hidden inline-flex items-center gap-2 flex-none h-7 py-0 pr-[5px] pl-[13px] border-0 rounded-full outline-none bg-foreground text-background text-ui font-normal leading-ui whitespace-nowrap pointer-events-none [transform-origin:var(--transform-origin)] [transition:opacity_150ms_ease-out,transform_150ms_ease-out] [&>span:only-child]:pr-2 [&:is([data-starting-style],_[data-ending-style])]:opacity-0 [&:is([data-starting-style],_[data-ending-style])]:[transform:scale(0.96)] [&[data-closed]:not([data-ending-style])]:hidden data-instant:[transition:none] motion-reduce:[transition:none]!" side={side} sideOffset={offset}>
        <span>{children}</span>
        {shortcut ? <TooltipShortcut className="tooltip-kbd inline-flex items-center justify-center flex-none min-w-8 h-4.5 py-0 px-2 rounded-full bg-[color-mix(in_srgb,var(--bg)_25%,transparent)] text-caption leading-caption" /> : null}
      </TooltipContent>
    </TooltipRoot>
  );
}
