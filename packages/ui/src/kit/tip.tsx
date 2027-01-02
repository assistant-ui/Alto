import { isFocusFromKeyboard } from "@ui-sdk/core";
import { tooltip } from "@ui-sdk/core/tooltip";
import { renderElement } from "@ui-sdk/react/primitive";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type FocusEvent, type HTMLAttributes, type MouseEvent, type ReactElement, type ReactNode } from "react";
import { flushSync } from "react-dom";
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
// Firefox tells of a pointer that enters only where somebody listened before it came over: a tip made as the button is
// first reached (Reached) would miss the first one on the page.
globalThis.document?.addEventListener("pointerenter", () => {});

type Given = HTMLAttributes<HTMLElement>;

/** Hands on what a tip or a menu gives the button it is for. */
function Hand({ to, ...given }: { to: (given: Given) => void }) {
  useLayoutEffect(() => to(given));
  return null;
}

/**
 * A button that gets its tip or its menu (`children`, around the trigger they are given) as it is first reached: in a list of
 * hundreds they were most of what it took to draw, and few are ever used. Until then it `says` what they have it say, and
 * `until` stands in their place. It stays the same button, and what reached it goes to them too.
 */
export function Reached({ button, says, until, children }: { button: ReactElement; says: Given; until?: ReactNode; children: (trigger: ReactElement) => ReactNode }) {
  const [reached, setReached] = useState(false);
  const [given, give] = useState<Given>();
  const came = useRef<{ focus?: FocusEvent<HTMLElement>; click?: MouseEvent<HTMLElement> }>({});
  const popups = useMemo(() => {
    if (!reached) return until;
    const to = (given: Given) => {
      give(given);
      // Once the button has it.
      queueMicrotask(() => {
        const { focus, click } = came.current;
        came.current = {};
        if (focus) given.onFocus?.(focus);
        if (click) given.onClick?.(click);
      });
    };
    return children(<Hand to={to} />);
  }, [reached, until, children]);
  const first: Given = {
    ...says,
    // At once: the pointer enters it next, which is what a tip waits for. A focus or a click may come from an effect, where React can't.
    onPointerOverCapture: () => flushSync(() => setReached(true)),
    onFocus: (e) => {
      if (isFocusFromKeyboard()) came.current.focus = e;
      setReached(true);
    },
    onClick: (e) => {
      came.current.click = e;
      setReached(true);
    },
  };
  return (
    <>
      {renderElement("button", given ?? first, button)}
      {popups}
    </>
  );
}

function Keys({ shortcut }: { shortcut: string }) {
  return <span className="tip-keys">{keys(shortcut, useMac())}</span>;
}

/** A control's name, on hover and on keyboard focus, unless what it opens is open. The control is its one child. */
export function Tip({ label, shortcut, side = "bottom", children }: { label: string; shortcut?: string; side?: Side; children: ReactElement }) {
  const id = useId();
  const words = (
    <>
      {label}
      {shortcut && <Keys shortcut={shortcut} />}
    </>
  );
  const tip = (trigger: ReactElement) => (
    <Tooltip delay={500} onOpenChange={(open, { event, cancel }) => open && (event?.target as Element | null)?.closest("[aria-expanded='true']") && cancel()}>
      <TooltipTrigger render={trigger} />
      <TooltipContent className="tip" side={side} sideOffset={8}>
        {words}
      </TooltipContent>
    </Tooltip>
  );
  // One with no name of its own may get it from the tip, which finds that out on the page.
  if (!(children.props as Given)["aria-label"]) return tip(children);
  // The words are there from the start, in the tip's own place: a screen reader says them, and the last child of a bar is the same one after.
  return (
    <Reached button={children} says={{ type: "button", "aria-describedby": id } as Given} until={<div id={id} hidden>{words}</div>}>
      {tip}
    </Reached>
  );
}
