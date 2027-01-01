// Browse, which people know as Library: the person's files on every host, as a file manager shows them. One page, with everything
// they have, and the folders opened from it: in the Default view, by tabs of kinds, or as icons, a list, a table, columns or a gallery, in groups of days or kinds when in that
// order, what there is to say about the selected one beside them, with files open there to use, and the path to it under
// them. A double press opens a file in its own app. Its owner renames, moves, shares and deletes it; Delete goes to its
// host's Trash where it has one, which is the last tab here and a page of Alto's own. Anyone else leaves it.
// Search finds a file on any host, a folder of the person's, or an app, by name.
// It reads only what alto.files.*() gives, which the shell gives Alto's own file apps alone, and never a file's data.
// Nothing is kept here but how the person likes to look at it, and where they were. Drawn with the kit (alto-ui/kit,
// .claude/skills/alto-app/design.md).
import "./styles.css";
import { showMarks } from "alto-ui/hidden-marks";
import { composing } from "alto-ui/keys";
import { Toasts, useNarrow, type Toast } from "alto-ui/kit";
import { Panels } from "alto-ui/kit/panels";
import { choosesAll } from "alto-ui/marquee";
import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Asking } from "./asking";
import { Bar } from "./bar";
import { BrowseContext, WIDE, type Browse } from "./browse-context";
import { useFirstContent } from "../../shared/first-content";
import { awaited, trashUnread, unlisted } from "./files";
import { Pane } from "./pane";
import { PathBar } from "./path-bar";
import { Side, SideTabs } from "./side";
import { TableFoot } from "./table";
import { useBrowseActions } from "./use-browse-actions";
import { useBrowseDrop } from "./use-browse-drop";
import { useAppMetadata, useBrowseIndex } from "./use-browse-index";
import { useBrowseVisit } from "./use-browse-visit";

/** Browse runs no file of its own, so there is no connection to lose: the toasts only say what went wrong. */
const ONLINE = { degraded: false as const, reconnect() {} };

let said = 0;

function App() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const narrow = useNarrow();
  const box = useRef<HTMLInputElement>(null);

  const nextToast = () => ++said;
  const say = (said: string, problem = false, action?: Toast["action"]) => {
    // It may name something, by a name somebody else chose.
    const text = showMarks(said);
    const id = nextToast();
    setToasts((all) => [...all.filter((t) => t.text !== text), { id, text, problem, action }]);
    // What went wrong stays until it is closed: Library may be behind another tab as it comes, and isn't told.
    if (!problem) setTimeout(() => setToasts((all) => all.filter((t) => t.id !== id)), 4000);
  };

  const idx = useBrowseIndex(say);
  const nav = useBrowseVisit({ index: idx.index, trash: idx.trash, setListed: idx.setListed });
  useAppMetadata({ index: idx.index, place: nav.place, query: nav.query, view: nav.view, filter: nav.filter, columns: nav.columns, all: nav.all, entries: nav.entries, page: nav.page, picked: nav.picked });

  const { index, trash, binned, failed } = idx;
  const { place, inTrash, query, entries, selected, several } = nav;
  const short = !index || (inTrash && !binned) || awaited(index, place, query.trim()).length ? "waiting" : (inTrash && (binned === "failed" || trashUnread(trash))) || unlisted(index, place, query.trim()) ? "unread" : undefined;
  useFirstContent(failed ? "failed" : entries.length ? "ready" : short === "waiting" ? undefined : short === "unread" ? "degraded" : "empty");
  useFirstContent(index && !failed && !short ? "listed" : undefined);
  // Where New puts things: in this folder, else at the top of the host that keeps folders. This device takes neither.
  const own = place.at === "folder" ? index?.hosts.find((h) => h.id === place.host) : undefined;
  const keeps = own?.folders ? own : index?.hosts.find((h) => h.folders);
  const takes = own && own.id !== "device" ? own : keeps;
  const folderOn = (host: { id: string }) => (place.at === "folder" && host.id === place.host ? place.folder : "");

  const wantsFocus = useRef(false);
  useEffect(() => {
    if (!wantsFocus.current) return;
    wantsFocus.current = false;
    const pane = document.querySelector(".pane");
    (pane?.querySelector<HTMLElement>("[role=option][aria-selected=true]") ?? pane?.querySelector<HTMLElement>("[role=option][tabindex='0']"))?.focus();
  });
  const [, redraw] = useState(0);
  const focusSoon = () => ((wantsFocus.current = true), redraw((n) => n + 1));

  const drop = useBrowseDrop({
    index,
    inTrash,
    own,
    keeps,
    takes,
    folderOn,
    several,
    marked: nav.marked,
    made: idx.made,
    list: idx.list,
    load: idx.load,
    run: idx.run,
    say,
    setToasts,
    setMarked: nav.setMarked,
    nextToast,
  });

  const { ask, closeAsk, actions } = useBrowseActions({
    index,
    trash,
    place,
    selected,
    marked: nav.marked,
    setMarked: nav.setMarked,
    query,
    keeps,
    takes,
    folderOn,
    made: idx.made,
    load: idx.load,
    run: idx.run,
    outOfTrash: idx.outOfTrash,
    setListed: idx.setListed,
    say,
    go: nav.go,
    nowOf: nav.nowOf,
    dropTabs: nav.dropTabs,
    carriedOf: drop.carriedOf,
    moveInto: drop.moveInto,
  });

  const b: Browse = {
    index,
    trash,
    trashFailed: binned === "failed",
    failed,
    place,
    query: query.trim(),
    typed: query,
    entries,
    namesakes: nav.sameNames,
    total: nav.all.length,
    short,
    selected,
    picked: nav.picked,
    several,
    marked: several.length ? several.map((e) => e.id) : selected ? [selected] : [],
    markedIds: nav.view === "gallery" && nav.markedIds.size > 1 ? new Set(selected ? [selected] : []) : nav.markedIds,
    mark: nav.setMarked,
    view: narrow && WIDE.includes(nav.view) ? "list" : nav.view,
    setView: nav.setView,
    page: nav.page,
    turnTo: nav.turnTo,
    perPage: nav.perPage,
    setPerPage: nav.setPerPage,
    columns: nav.columns,
    setColumns: nav.setColumns,
    order: nav.order,
    sorts: nav.sorts,
    setOrder: nav.setOrder,
    filter: nav.filter,
    setFilter: nav.setFilter,
    choices: nav.choices,
    gathered: nav.gathered,
    over: drop.over,
    load: () => void idx.load(),
    go: nav.go,
    showKind: nav.showKind,
    up: nav.up,
    select: nav.setSelected,
    focusSoon,
    find: nav.find,
    // A file keeps its tab, and runs on in it, when its key changes, as one on this device does when Alto moves it to the cloud.
    tabs: nav.tabs,
    shown: nav.shown,
    had: nav.had,
    coming: nav.coming,
    showTab: nav.showTab,
    openHere: nav.openHere,
    closeTab: nav.closeTab,
    pickFiles: drop.pickFiles,
    dragOf: drop.dragOf,
    dropOn: drop.dropOn,
    ...actions,
  };

  // "/" is Search, ⌘[ and ⌘] go back and forward, ⌘↑ goes to the folder this one is in, Escape leaves a search or a selection.
  const onKey = useRef<(e: KeyboardEvent) => void>(undefined);
  useEffect(() => {
    onKey.current = (e) => {
      // Not while typing, in a dialog or in a menu.
      if (composing(e) || (e.target as Element).closest?.("input, textarea, dialog, [popover]")) return;
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "/" && !mod && !e.altKey) {
        e.preventDefault();
        box.current?.focus();
        box.current?.select();
      } else if (mod && (e.key === "[" || e.key === "]")) {
        e.preventDefault();
        history.go(e.key === "[" ? -1 : 1);
      } else if (mod && e.key === "ArrowUp") {
        e.preventDefault();
        nav.up();
        focusSoon();
      } else if (choosesAll(e) && b.view !== "gallery") {
        e.preventDefault();
        nav.setMarked(entries.map((one) => one.id));
      } else if (several.length && (e.key === "Delete" || (mod && e.key === "Backspace"))) {
        e.preventDefault();
        if (!e.repeat) b.removeAll(several);
      } else if (e.key === "Escape") {
        if (query) nav.setQuery("");
        else nav.setSelected("");
      }
    };
  });
  useEffect(() => {
    const listen = (e: KeyboardEvent) => onKey.current!(e);
    addEventListener("keydown", listen);
    return () => removeEventListener("keydown", listen);
  }, []);

  return (
    <BrowseContext value={b}>
      <Panels
        headers={{ main: <Bar box={box} />, right: <SideTabs /> }}
        sizes={{ right: ["320px", "232px", "70%"] }}
        toggles={{ right: false }}
        keepAs="library"
        right={<Side />}
      >
        <Pane />
        {b.view === "table" ? <TableFoot /> : <PathBar />}
      </Panels>
      <Toasts connection={ONLINE} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
      <input
        ref={drop.picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = "";
          drop.onFilesPicked(files);
        }}
      />
      <Asking ask={ask} onClose={closeAsk} say={say} />
    </BrowseContext>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
