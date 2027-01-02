import { tooltip } from "@ui-sdk/core/tooltip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useSyncExternalStore, type ReactElement } from "react";
import { MAC } from "../input/keys";

export { MAC };
const never = () => () => {};
/** Whether this is a Mac, for what draws a shortcut. A server doesn't know whose page it draws, so there it is no. */
export const useMac = () => useSyncExternalStore(never, () => MAC, () => false);
/** A shortcut as this computer's keyboard names it: keys("mod+shift+z") is ⇧⌘Z on a Mac, Ctrl+Shift+Z elsewhere. */
export const keys = (shortcut: string, mac = MAC): string => keyParts(shortcut, mac).join(mac ? "" : "+");

/** The keys of a shortcut, each as its own words: "⌘" and "K". */
export function keyParts(shortcut: string, mac = MAC): string[] {
  // The key may be + itself.
  const parts = shortcut.split("+");
  const key = parts.pop() || "+";
  const names: Record<string, string> = { enter: "↵", delete: "⌫", up: "↑", down: "↓", left: "←", right: "→" };
  const last = names[key] ?? (key.length === 1 ? key.toUpperCase() : key[0]!.toUpperCase() + key.slice(1));
  if (!mac) return [...parts.filter(Boolean).map((p) => (p === "mod" ? "Ctrl" : p[0]!.toUpperCase() + p.slice(1))), last];
  return [...["alt", "shift", "mod"].flatMap((p) => (parts.includes(p) ? [p === "alt" ? "⌥" : p === "shift" ? "⇧" : "⌘"] : [])), last];
}

export type Side = "top" | "right" | "bottom" | "left";

// The first popup of each kind writes rules on the document, and the browser then styles and lays out all of it again: a
// long page freezes as the pointer first rests on a button. One made and gone here, and where the kit has the other kinds
// (menu.tsx, dialog.tsx), writes them as the app starts, before there is a page. A menu has only rules that a tip has too.
tooltip({ id: "", open: false }).destroy();

/** A control's name, on hover and on keyboard focus, unless what it opens is open. The control is its one child. */
export function Tip({ label, shortcut, side = "bottom", children }: { label: string; shortcut?: string; side?: Side; children: ReactElement }) {
  const mac = useMac();
  return (
    <Tooltip delay={500} onOpenChange={(open, { event, cancel }) => open && (event?.target as Element | null)?.closest("[aria-expanded='true']") && cancel()}>
      <TooltipTrigger render={children} />
      <TooltipContent className="tip" side={side} sideOffset={8}>
        {label}
        {shortcut && <span className="tip-keys">{keys(shortcut, mac)}</span>}
      </TooltipContent>
    </Tooltip>
  );
}
