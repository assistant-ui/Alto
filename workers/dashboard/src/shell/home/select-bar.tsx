import { useEffect, useLayoutEffect, useRef, type ReactNode } from "react";

/** How high the bar is, and how far from the picked icons it floats. */
const TOOLS = 36;
const GAP = 12;

/** An action in the bar said in words, and the hairline between its parts. */
export const selectAct = "select-act [.select-bar_&]:flex [.select-bar_&]:items-center [.select-bar_&]:gap-1 [.select-bar_&]:py-0 [.select-bar_&]:px-1.5 [.select-bar_&]:text-[length:12px] [.select-bar_&]:font-normal [.select-bar_&]:whitespace-nowrap max-[520px]:[&>span]:hidden";
export const selectLine = "select-line flex-none w-px h-5 my-0 mx-0.5 rounded-[1px] bg-kit-track";
export const selectCount = "select-count flex-none py-0 pr-1.5 pl-2 text-kit-ink-2 text-[length:12px] whitespace-nowrap";

/**
 * The toolbar of what is picked on Home or a start page, as aiellie.apps' Apps floats its own (apps/apps/src/chosen.tsx):
 * over its middle, or under it where there is no room over it, and never off the page, under the header or past the
 * window's foot. It scrolls with it. `find`: the picked thing with an id, on a page that isn't Home (a start page's files).
 * `under`: what it stays under there, where that isn't the header (that page's toolbar).
 */
export function SelectBar({ ids, children, under = () => document.querySelector(".header"), find = (id) => document.querySelector(`.app-grid > li[data-id="${CSS.escape(id)}"]`) }: { ids: string[]; children: ReactNode; under?: () => Element | null; find?: (id: string) => Element | null }) {
  const ref = useRef<HTMLDivElement>(null);
  const place = () => {
    const bar = ref.current!;
    const home = bar.offsetParent!.getBoundingClientRect();
    const icons = ids.flatMap((id) => find(id)?.getBoundingClientRect() ?? []);
    if (!icons.length) return;
    const middle = (Math.min(...icons.map((r) => r.left)) + Math.max(...icons.map((r) => r.right))) / 2;
    // The highest it goes: clear of the header, or that toolbar. The lowest: clear of the window's foot.
    const highest = (under()?.getBoundingClientRect().bottom ?? 0) + 4;
    const lowest = innerHeight - 8 - TOOLS;
    const above = Math.min(...icons.map((r) => r.top)) - GAP - TOOLS;
    const below = Math.max(...icons.map((r) => r.bottom)) + GAP;
    const y = Math.max(highest, Math.min(above < highest && below <= lowest ? below : above, lowest));
    bar.style.maxWidth = `${home.width - 16}px`;
    bar.style.translate = `round(clamp(8px, ${Math.round(middle - home.left)}px - 50%, ${home.width - 8}px - 100%), 1px) ${Math.round(y - home.top)}px`;
  };
  // With every render of Home: its icons may have moved.
  useLayoutEffect(place);
  const placed = useRef(place);
  placed.current = place;
  // And on a resize, or a scroll of Home (its scroller, in capture): the icons move under the header, so where it
  // fits changes.
  useEffect(() => {
    const onMove = () => placed.current();
    window.addEventListener("resize", onMove);
    window.addEventListener("scroll", onMove, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", onMove);
      window.removeEventListener("scroll", onMove, { capture: true });
    };
  }, []);
  return (
    // The picked apps' toolbar (shell/home/select-bar.tsx, which places it), as aiellie.apps' Apps has it
    // (apps/apps/src/app.css .float, .tools): Decks' toolbar, with how many are picked at its head, in the kit's
    // tokens.
    <div ref={ref} className="select-bar absolute top-0 left-0 z-2 flex items-center gap-0.5 h-9 py-0 px-1 overflow-x-auto [overscroll-behavior:contain] rounded-[12px] bg-kit-surface [box-shadow:0_0_0_0.5px_#00000010,0_12px_14px_-1.5px_#0000001f] text-kit-ink [scrollbar-width:none] [animation:select-bar_120ms_ease-out] [&_button:is(.select-act,_.icon-button)]:flex-none [&_button:is(.select-act,_.icon-button)]:h-7 [&_button:is(.select-act,_.icon-button)]:border-0 [&_button:is(.select-act,_.icon-button)]:rounded-[8px] [&_button:is(.select-act,_.icon-button)]:[background:none] [&_button:is(.select-act,_.icon-button)]:text-inherit [&_button:is(.select-act,_.icon-button)]:[transition:background-color_80ms_ease-out] [&_button.icon-button]:w-7 [&_button_svg]:w-4 [&_button_svg]:h-4 [&_button:is(.select-act,_.icon-button):is(:hover,_:focus-visible)]:bg-kit-hover [&&.select-bar]:[&_button:is(.select-act,_.icon-button):active]:bg-kit-press [&_button.icon-button.danger]:text-danger [&_button.icon-button.danger:hover:not(:disabled)]:text-danger [&.select-bar]:[&_button.icon-button.danger:is(:hover,_:focus-visible)]:bg-danger-soft [&&.select-bar.select-bar]:[&_button.icon-button.danger:active]:bg-kit-danger-soft" role="toolbar" aria-label={ids.length === 1 ? "1 app selected" : `${ids.length} apps selected`}>
      {children}
    </div>
  );
}
