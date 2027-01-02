import { alto } from "@alto-os/sdk";
import { MODAL } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

let open: Element[] | undefined;

/** The dialogs, menus and notices that are open. Each file shown over the page asks at each change of it: one look is for all that ask at once. With `:popover-open` in the selector, Chrome takes many times as long over a long list. */
function opened() {
  if (!open) queueMicrotask(() => (open = undefined));
  return (open ??= [...[...document.querySelectorAll(".menu, .toasts")].filter((el) => el.matches(":popover-open")), ...document.querySelectorAll(MODAL)]);
}

/** Whether a dialog that `slot` isn't in is open, or a menu or a notice over the box it is in. One `under` the page has what covers it over it already. */
function useCovered(slot: RefObject<HTMLElement | null>, under: boolean) {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (under) return;
    const over = (el: Element) => {
      if (el.contains(slot.current)) return false;
      if (el.matches(MODAL)) return true;
      const [a, b] = [el, slot.current!.parentElement!].map((x) => x.getBoundingClientRect()) as [DOMRect, DOMRect];
      return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    };
    const look = () => slot.current && setCovered(opened().some(over));
    // A menu has its place a moment after it opens.
    const toggled = () => (look(), requestAnimationFrame(look));
    // One taken out of the page while it is open says nothing as it goes.
    const gone = new MutationObserver(look);
    gone.observe(document.body, { childList: true, subtree: true });
    document.addEventListener("toggle", toggled, true);
    look();
    return () => (gone.disconnect(), document.removeEventListener("toggle", toggled, true));
  }, [slot, under]);
  return covered && !under;
}

/**
 * The file itself, live, in its own app: at its key after "see:" only to see (seenAt), after "use:" to use (opensHere). Alto lays
 * that app's page over this one, so it steps aside for a menu or a dialog, or while `away`, and it starts once the panel
 * is still and the person has stopped on the file (`wait`). Aside it keeps its size, so its page doesn't move.
 */
export function LiveFile({ address, away = false, wait = 350 }: { address: string; away?: boolean; wait?: number }) {
  const slot = useRef<HTMLDivElement>(null);
  const aside = useCovered(slot, address.startsWith("under:")) || away;
  useEffect(() => {
    let shown: { remove(): void } | undefined;
    const start = setTimeout(() => (shown = alto.embedFile(slot.current!, address)), wait);
    return () => (clearTimeout(start), shown?.remove());
  }, [address]);
  // Alto follows the slot as it scrolls or sizes, and this is neither, nor is what is over it in Info coming in.
  useLayoutEffect(() => void slot.current!.dispatchEvent(new Event("scroll")), [aside]);
  useEffect(() => {
    const over = slot.current!.closest(".info-about > div");
    if (!over) return;
    const moved = new ResizeObserver(() => slot.current?.dispatchEvent(new Event("scroll")));
    moved.observe(over);
    return () => moved.disconnect();
  }, []);
  return <div ref={slot} className="preview-live" data-aside={aside || undefined} />;
}
