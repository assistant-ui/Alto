import { useNarrow } from "alto-ui/kit";
import { chooses } from "alto-ui/marquee";
import { usePanels } from "alto-ui/kit/panels";
import { useEffect, useInsertionEffect, useRef, type DragEvent, type MouseEvent, type RefObject } from "react";
import { opensInTrash, entryOf, items, type Entry } from "./files";
import { touch, useBrowse, type Browse } from "./browse-context";

// --- One thing in a view

/** The things a tap is opening: another tap on one meanwhile is the same one's. */
const opening = new Set<string>();

/** What a view gives each of its things: what of the page shows on it, so of thousands only those a change shows on are drawn again. */
export interface Given {
  entry: Entry;
  /** The one in the tab order. */
  lead: boolean;
  on: boolean;
  /** Something is being dragged over it. */
  over: boolean;
  drags: boolean;
  /** Where it is, when another has its name (namesakes). */
  where: string | undefined;
  /** What its menu is for: it, or all that is selected with it. */
  of: string;
  /** The page as it is when something is done with the thing. That it changed draws none again. */
  now: RefObject<{ b: Browse; panels: ReturnType<typeof usePanels>; narrow: boolean }>;
}

/** What each of `entries` is given (Given). */
export function useGiven(entries: Entry[]): (entry: Entry) => Given {
  const b = useBrowse();
  const panels = usePanels();
  const narrow = useNarrow();
  const now = useRef({ b, panels, narrow });
  // With the page it was drawn for, and before a layout effect gives a thing the focus.
  useInsertionEffect(() => void (now.current = { b, panels, narrow }));
  const lead = leadOf(entries, b.selected);
  return (entry) => {
    const on = b.markedIds.has(entry.id);
    return { entry, lead: entry.id === lead, on, over: b.over === entry.id, drags: !!b.dragOf(entry).draggable, where: b.namesakes?.get(entry.id), of: on && b.several.length ? items(b.several.length) : entry.name, now };
  };
}

/**
 * What makes an element one of the pane's things. `column`: in the columns, the folder its column lists: a press on a
 * row of another column goes to that column's folder, with the row selected. `tapPicks`: a tap selects on a touch screen
 * too, where the view has another way to open.
 */
export function optionOf({ entry, lead, on, over, drags, now }: Given, { column, tapPicks }: { column?: string; tapPicks?: boolean } = {}) {
  /** Whether a press opens it at once: a tap, on a touch screen. */
  const taps = touch && !tapPicks && (entry.kind !== "trashed" || opensInTrash(entry));
  /** Whether a press takes it in among the selected, or lets it go: with Shift or ⌘, and not in the gallery, which shows one. */
  const turns = (e: MouseEvent) => {
    const { view, place, query } = now.current.b;
    // A folder preview can contain the very same entry as Library or Search.
    return chooses(e) && view !== "gallery" && (column === undefined || (!query && place.at === "folder" && column === place.folder));
  };
  const pick = () => {
    const { b } = now.current;
    if (b.selected === entry.id) return;
    if (column === undefined || entry.kind === "app" || entry.kind === "draft" || (b.place.at === "folder" && column === b.place.folder)) b.select(entry.id);
    else b.go({ at: "folder", host: "folder" in entry ? entry.folder.host : entry.file.host, folder: column }, entry.id);
  };
  const drop = "folder" in entry && (() => now.current.b.dropOn(entry.id, entry.folder.host, entry.folder.id));
  return {
    role: "option",
    "data-id": entry.id,
    "data-taps": taps || undefined,
    tabIndex: lead ? 0 : -1,
    "aria-selected": on,
    "data-over": over || undefined,
    // Focus selects one alone, so such a press gives it none.
    onMouseDown: (e: MouseEvent) => void (turns(e) && e.preventDefault()),
    onClick: (e: MouseEvent<HTMLElement>) => {
      const { b, panels, narrow } = now.current;
      if (turns(e)) return b.mark(on ? b.marked.filter((id) => id !== entry.id) : [...b.marked, entry.id]);
      if (taps) {
        if (opening.has(entry.id)) return;
        opening.add(entry.id);
        return void Promise.resolve(b.open(entry)).finally(() => opening.delete(entry.id));
      }
      pick();
      e.currentTarget.focus({ preventScroll: true });
      // On a narrow page the panel is a sheet, over the gallery's own large one.
      if (!("folder" in entry) && !panels.isOpen("right") && !(narrow && b.view === "gallery")) panels.toggle("right");
    },
    onFocus: (e: { target: EventTarget; currentTarget: EventTarget }) => void (e.target === e.currentTarget && !on && pick()),
    ...(drags && { draggable: true, onDragStart: (e: DragEvent<HTMLElement>) => now.current.b.dragOf(entry).onDragStart!(e) }),
    ...(drop && {
      onDragOver: (e: DragEvent<HTMLElement>) => drop().onDragOver!(e),
      onDragLeave: (e: DragEvent<HTMLElement>) => drop().onDragLeave!(e),
      onDrop: (e: DragEvent<HTMLElement>) => drop().onDrop!(e),
    }),
  } as const;
}

/**
 * A double press opens the thing its first press was on. The first one opens the Info panel, which can move something
 * else, or a sheet, under the second. A finger's or a pen's second press is one only on the same thing: where the first
 * brought up something else, it is a press on that. It opens nothing a tap opened already (`data-taps`).
 */
export function useDoublePress() {
  const b = useBrowse();
  const now = useRef(b);
  now.current = b;
  useEffect(() => {
    let first: { entry: Entry; open?: boolean; x: number; y: number; at: number } | undefined;
    let opened = false;
    /** Whether the thing is still where the press is, a sheet over it or not. */
    const there = (e: globalThis.PointerEvent, id: string) =>
      [...document.querySelectorAll(`.pane [data-id="${CSS.escape(id)}"]`)].some((node) => {
        const r = node.getBoundingClientRect();
        return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      });
    // As it goes down, before a sheet's backdrop takes it: there it is never a click, or a second one.
    const down = (e: globalThis.PointerEvent) => {
      const mouse = e.pointerType === "mouse";
      opened = !!first && e.button === 0 && e.timeStamp - first.at < 500 && Math.hypot(e.clientX - first.x, e.clientY - first.y) < 6 && (mouse || there(e, first.entry.id));
      if (!opened) return;
      e.preventDefault();
      e.stopPropagation();
      if (!first!.open) now.current.open(first!.entry);
      // Another tap on it is still the same one's.
      first = mouse ? undefined : { ...first!, open: true, at: e.timeStamp };
    };
    const press = (e: globalThis.MouseEvent) => {
      // Its second press's own click, which the keyboard's never is (`detail` 0): that one goes through, whatever came before.
      const second = opened && e.detail > 0;
      opened = false;
      if (second) return e.preventDefault(), e.stopPropagation();
      const at = e.target as Element;
      const node = !chooses(e) && !at.closest("button, a") && at.closest<HTMLElement>(".pane [data-id]");
      const id = node && node.dataset.id;
      const { entries, index } = now.current;
      const entry = id ? (entries.find((one) => one.id === id) ?? (index && entryOf(index, id))) : undefined;
      first = entry && { entry, open: !!node && !!node.dataset.taps, x: e.clientX, y: e.clientY, at: e.timeStamp };
    };
    addEventListener("pointerdown", down, true);
    addEventListener("click", press, true);
    return () => (removeEventListener("pointerdown", down, true), removeEventListener("click", press, true));
  }, []);
}

/** The one thing in the tab order: the selected one when it is among these, else the first. */
export const leadOf = (entries: Entry[], selected: string) => (entries.some((e) => e.id === selected) ? selected : entries[0]?.id);
