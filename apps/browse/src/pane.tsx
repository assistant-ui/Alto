// What is in the place Browse is at, five ways: icons, a list, a table, columns that go a folder deeper to the right, and a
// gallery, one thing large over a strip of them all. A press selects, and shows a file in the Info panel; a double press opens (one
// press on a touch screen), and a right press or a long one opens what can be done.
// The arrow keys move through them; only one is in the tab order.
import { Menu as MenuRoot, MenuContent, MenuContextTrigger } from "@ui-sdk/react/menu";
import { SkeletonReveal } from "alto-ui/kit";
import { useMarquee } from "alto-ui/marquee";
import { useEffect, useLayoutEffect, useRef, type DragEvent, type KeyboardEvent, type MouseEvent, type PointerEvent, type WheelEvent } from "react";
import { createPortal, flushSync } from "react-dom";
import { trashUnread, items, placeName } from "./files";
import { useBrowse } from "./browse-context";
import { MenuItems } from "./entry-menu";
import { useDoublePress } from "./use-option";
import { Tiles } from "./tiles";
import { Cards } from "./cards";
import { List } from "./list";
import { Rows } from "./table";
import { Columns } from "./columns";
import { Gallery } from "./gallery";
import { PaneSkeleton } from "./pane-skeleton";
import { Nothing } from "./nothing";

// --- The pane

/** The thing an arrow, Home or End goes to from `from`, as its view lays them out: on tiles and in the list, up and down go a row; a gallery's strip is one row. */
function optionFrom(from: HTMLElement, key: string): HTMLElement | undefined {
  if (!key.startsWith("Arrow") && key !== "Home" && key !== "End") return;
  const list = from.closest<HTMLElement>("[role=listbox]");
  if (!list) return;
  const all = [...list.querySelectorAll<HTMLElement>("[role=option]")];
  const at = all.indexOf(from);
  if (list.classList.contains("thumbs")) return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  if (!list.matches(".tiles, .list")) return { ArrowUp: all[at - 1], ArrowDown: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  // Groups leave rows short, so the row above or below is the one drawn there: its tile over or under this one, else its last.
  if (key !== "ArrowUp" && key !== "ArrowDown") return { ArrowLeft: all[at - 1], ArrowRight: all[at + 1], Home: all[0], End: all.at(-1) }[key];
  const step = key === "ArrowUp" ? -1 : 1;
  const top = from.offsetTop;
  let i = at + step;
  while (all[i]?.offsetTop === top) i += step;
  const next = all[i]?.offsetTop;
  if (next === undefined) return;
  // Its middle, as the kinds of things in one view don't start at the same edge.
  const middle = from.offsetLeft + from.offsetWidth / 2;
  const row: HTMLElement[] = [];
  for (; all[i]?.offsetTop === next; i += step) row.push(all[i]!);
  if (step < 0) row.reverse();
  return row.findLast((one) => one.offsetLeft <= middle) ?? row[0];
}

/**
 * Where the selected thing with the keyboard goes from the list (deleted, moved, put back), the one nearest its place has
 * it: of what is still selected, or else of all, which is selected then. The next one, or with none after it the last.
 */
function useKeptPlace() {
  const b = useBrowse();
  /** What had the keyboard last on this page, where that is a thing in the list. */
  const on = useRef<HTMLElement>(null);
  const list = JSON.stringify([b.place, b.query, b.view]);
  /** The things drawn, and the order of all in the list: as they are drawn, between those on the pages before and after. */
  const draw = () => {
    const all = new Map([...document.querySelectorAll<HTMLElement>(".pane [role=option]")].map((one) => [one.dataset.id!, one]));
    const listed = b.entries.map((e) => e.id);
    const from = listed.findIndex((id) => all.has(id));
    const rest = (ids: string[]) => ids.filter((id) => !all.has(id));
    return { list, all, order: [...rest(listed.slice(0, from)), ...all.keys(), ...rest(listed.slice(from))] };
  };
  /** The list it was last in. */
  const drawn = useRef<ReturnType<typeof draw>>(undefined);
  useLayoutEffect(() => {
    const [was, thing] = [drawn.current, on.current];
    if (!thing) return;
    const now = (drawn.current = draw());
    if (thing.isConnected) return;
    on.current = null;
    const id = thing.dataset.id!;
    if (thing.ariaSelected !== "true" || now.order.includes(id) || was?.list !== list || document.activeElement !== document.body) return;
    const left = b.entries.some((e) => b.markedIds.has(e.id));
    const at = was.order.indexOf(id);
    const can = (id: string) => now.all.has(id) && (!left || b.markedIds.has(id));
    const next = was.order.slice(at).find(can) ?? was.order.slice(0, at).findLast(can);
    if (next === undefined) return;
    on.current = now.all.get(next)!;
    // While Alto asks, over the page, the keyboard isn't the page's to give.
    if (document.hasFocus()) on.current.focus();
    if (!left) b.select(next);
  });
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    const focused = ({ target }: Event) => {
      if (target instanceof Element) {
        on.current = target.closest<HTMLElement>(".pane [role=option]");
        if (on.current) drawn.current = latest.current();
        // The page has the keyboard back, which Alto's question took from it.
      } else if (document.activeElement === document.body && on.current?.ariaSelected === "true") on.current.focus({ preventScroll: true });
    };
    addEventListener("focus", focused, true);
    return () => removeEventListener("focus", focused, true);
  }, []);
}

export function Pane() {
  const b = useBrowse();
  useKeptPlace();
  // With nothing to show yet but the locations, a host not heard from isn't empty.
  const waiting = !b.index || (!b.entries.some((e) => e.kind !== "location") && b.short === "waiting");
  useDoublePress();
  /** A right press selects the thing it was on, as a press does, or none: the menu is about what is selected. */
  const pick = (target: EventTarget | null | undefined) => {
    if (!(target instanceof Element)) return;
    const on = target.closest<HTMLElement>("[data-id]");
    // On one of several, the menu is for them all.
    if (on?.dataset.id && b.markedIds.has(on.dataset.id)) return;
    // Its focus selects it, and in the columns goes to its column's folder.
    flushSync(() => {
      // The gallery's large one takes no focus.
      if (on?.role !== "option") b.select(on?.dataset.id ?? "");
      else on.focus({ preventScroll: true });
    });
  };
  function onKeyDown(e: KeyboardEvent<HTMLElement>) {
    const from = e.target as HTMLElement;
    if (from.getAttribute("role") !== "option") return;
    const mod = e.metaKey || e.ctrlKey;
    const entry = b.picked;
    const done = () => (e.preventDefault(), e.stopPropagation());
    // Held down, a key acts once: by its next repeat the keyboard is on another thing.
    if (e.repeat && (["Enter", "F2", "Delete"].includes(e.key) || (mod && ["ArrowDown", "Backspace"].includes(e.key)))) return done();
    if (e.key === "Enter" || (mod && e.key === "ArrowDown")) return entry && (done(), b.open(entry), "folder" in entry && b.focusSoon());
    if (e.key === "F2") return entry && b.canRename(entry) && (done(), b.rename(entry));
    if (e.key === "Delete" || (mod && e.key === "Backspace")) return entry && (done(), b.remove(entry));
    if (mod || e.altKey) return;
    const to = optionFrom(from, e.key);
    if (to) return done(), to.focus(), b.select(to.dataset.id!);
    if (b.view !== "columns") return;
    // In the columns, right goes into the selected folder and left goes back out of this one.
    if (e.key === "ArrowRight" && entry && "folder" in entry) done(), b.open(entry), b.focusSoon();
    else if (e.key === "ArrowLeft" && !b.query && b.place.at === "folder" && b.place.folder) done(), b.up(), b.focusSoon();
  }
  const here = b.place.at === "folder" && !b.query ? b.place : undefined;
  /** The list the band is in: in the columns it picks from one. */
  const ground = useRef<Element | null>(null);
  const band = useMarquee(
    b.marked,
    (ids) => {
      const column = ground.current instanceof HTMLElement ? ground.current.dataset.folder : undefined;
      // In another column than this folder's, it goes to that one for what it touched, as a press there does: the folder it leaves may be out of sight.
      if (ids.length && here && column !== undefined && column !== here.folder) b.go({ ...here, folder: column }, ids[0]);
      b.mark(ids);
    },
    () => ground.current?.querySelectorAll<HTMLElement>("[role=option]") ?? [],
  );
  /** A mouse drag from between the things, or from anywhere in a row but its picture and words, draws a band. */
  function onPointerDown(e: PointerEvent<HTMLElement>) {
    const at = e.target as Element;
    const on = at.closest("[data-id]");
    if (b.view === "gallery" || at.closest("button, a") || (on && (!on.matches(".row, .item") || at.closest(".glyph, .row-words")))) return;
    // The scrollbar's own drag scrolls.
    const box = at.getBoundingClientRect();
    if (!on && (e.clientX - box.left > at.clientLeft + at.clientWidth || e.clientY - box.top > at.clientTop + at.clientHeight)) return;
    const column = at.closest<HTMLElement>(".column");
    // Beside a list of its own, a folder's column is a look inside it.
    if (b.view === "columns" && (!column || (!here && column.dataset.folder !== undefined))) return;
    ground.current = column ?? e.currentTarget;
    band.onPointerDown(e);
  }
  return (
    <div className="pane-frame">
      {band.rect && createPortal(<div className="marquee" style={band.rect} aria-hidden />, document.body)}
      {b.failed ? (
        <div className="alone" role="alert">
          <p>{b.failed}</p>
          <button type="button" className="outline-btn" onClick={b.load}>
            Try again
          </button>
        </div>
      ) : (
        <SkeletonReveal loading={waiting} skeleton={<PaneSkeleton />}>
          {b.index && (
            <MenuRoot onOpenChange={(open, { event }) => void (open && pick(event?.target))}>
              <MenuContextTrigger
                className="pane"
                data-over={b.over === "pane" || undefined}
                onContextMenuCapture={(e) => pick(e.target)}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                // The table scrolls in its own column: a wheel over the room beside it is the table's too.
                onWheel={(e: WheelEvent<HTMLElement>) => {
                  if (b.view === "table" && !(e.target as Element).closest(".rows")) e.currentTarget.querySelector(".pane-scroll")?.scrollBy(0, e.deltaY * (e.deltaMode ? 16 : 1));
                }}
                // A press between the things selects none.
                onClick={(e: MouseEvent) => void ((e.target as Element).closest("[data-id], button, a") || b.select(""))}
                {...(here && b.view !== "columns" ? b.dropOn("pane", here.host, here.folder) : {})}
              >
                {b.entries.length > 0 && b.place.at === "trash" && trashUnread(b.trash) && (
                  <p className="pane-note" role="status">
                    {trashUnread(b.trash)}{" "}
                    <button type="button" className="outline-btn" onClick={b.load}>
                      Try again
                    </button>
                  </p>
                )}
                {!b.entries.length && (b.total > 0 || !(here && b.view === "columns")) ? (
                  <div className="alone">
                    <Nothing />
                  </div>
                ) : b.view === "cards" ? (
                  <Cards />
                ) : b.view === "icons" ? (
                  <Tiles />
                ) : b.view === "list" ? (
                  <List />
                ) : b.view === "table" ? (
                  <Rows />
                ) : b.view === "gallery" ? (
                  <Gallery />
                ) : (
                  <Columns />
                )}
              </MenuContextTrigger>
              <MenuContent className="menu" aria-label={b.several.length ? items(b.several.length) : (b.picked?.name ?? placeName(b.index, b.place))} style={{ width: 220 }}>
                <MenuItems />
              </MenuContent>
            </MenuRoot>
          )}
        </SkeletonReveal>
      )}
    </div>
  );
}

/** What a drag carries: files and folders, each by what its host calls it. */
export const DRAG = "application/x-alto-file";

export type Dragged = { kind: "file" | "folder"; key: string; host: string };

export const dragged = (e: DragEvent): Dragged[] | undefined => {
  const raw = e.dataTransfer.getData(DRAG);
  return raw ? (JSON.parse(raw) as Dragged[]) : undefined;
};
