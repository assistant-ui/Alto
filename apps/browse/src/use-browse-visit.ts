// Browse's place, selection, view/sort/filter choices, right-panel tabs, scroll restoration, pagination and kept visit.
import { type FileIndex, type TrashedFile } from "@alto-os/sdk";
import { keep, kept } from "alto-ui/kept";
import { ownKept, type Follow, type Own } from "alto-ui/own-kept";
import { sameItems } from "alto-ui/shared-kept";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { byTab, choicesIn, facetsOf, filters, inOrder, NO_FILTER, ofKind, passes, sortsOf, type Filter, type Order } from "./facets";
import { allAnswered, entriesIn, entryOf, entrySearch, folderId, gathers, isComing, namesakes, nearest, samePlace, seenAt, settled, trashSearch, type Entry, type FileEntry, type Place } from "./files";
import { PAGE_SIZES, VIEWS, type Had, type PageSize, type TableColumns, type View } from "./browse-context";
import { COLUMNS } from "./table-columns";
import { kindOnly } from "./view-menus";
import { orderFrom, SORTS, TRASH_SORTS, useKept, type Kept } from "./kept-looks";
import { addressOf, askedAt, HAD, placeAt, scrollers, sideOf, takenUp, VISIT, visitAt, type Scrolled, type Visit } from "./visit";

/** The files open in the right panel, and its tabs by when each was last shown (Browse). */
interface Beside {
  tabs: FileEntry[];
  shown: string[];
}

/** Without the tabs that are `gone`: the one shown before is shown then. */
const without = ({ tabs, shown }: Beside, gone: (tab: FileEntry) => boolean): Beside => {
  const ids = tabs.filter(gone).map((t) => t.id);
  return { tabs: tabs.filter((t) => !gone(t)), shown: shown.filter((id) => !ids.includes(id)) };
};

/** Where the person was, and what they looked for: theirs alone. The page is there before it is known whose it is. */
const following: Follow = { left: () => {}, known: () => {} };

const theirs: Own = ownKept({ left: () => following.left(), known: (...had) => following.known(...had) });

export function useBrowseVisit({
  index,
  trash,
  setListed,
}: {
  index: FileIndex | undefined;
  trash: TrashedFile[];
  setListed: Dispatch<SetStateAction<FileIndex | undefined>>;
}) {
  const [last] = useState(() => takenUp(theirs.kept<Visit>(VISIT)));
  /** Where the person is. Where they have been is the page's own history, whose steps Alto's Back and Forward take. */
  const [here, setHere] = useState(last.place);
  /** Whether they have gone anywhere on this page. */
  const travelled = useRef(false);
  /** The ids of what is selected: one thing, or several that a band touched or a press with Shift or ⌘ took in. */
  const [marked, setMarked] = useState<string[]>(last.marked);
  const setSelected = (id: string) => setMarked(id ? [id] : []);
  const [beside, setBeside] = useState<Beside>({ tabs: [], shown: last.shown });
  /** The tabs still to come back: once their files are listed. */
  const [coming, setComing] = useState<string[]>(last.tabs);
  /** Some are where a host or an app didn't answer: they are kept, unseen, for when it does. */
  const [missed, setMissed] = useState(false);
  const [query, setQuery] = useState(last.query);
  const [view, setView] = useKept<View>("view:2", VIEWS.map((v) => v.value), "cards");
  const [sort, setSort] = useKept<Kept>("sort", SORTS, "name");
  const [trashSort, setTrashSort] = useKept("trash-sort", TRASH_SORTS, "date");
  const [columns, setColumns] = useState(() => kept<TableColumns>("columns") ?? COLUMNS);
  const [perPage, setPerPage] = useKept<PageSize>("page-size", PAGE_SIZES, "10");
  const [leaf, setLeaf] = useState(last.page);
  const [filter, setFilter] = useState(last.filter);
  const [lately, setLately] = useState(last.lately);

  /** A tab's file as it is listed now, or as it was when the tab was opened. */
  const nowOf = (tab: FileEntry) => (index && (entryOf(index, tab.id) as FileEntry | undefined)) ?? tab;

  // A host or folder that went away: the nearest place still there.
  const place = useMemo(() => (index ? nearest(index, here) : here), [index, here]);
  const chosen: Order = place.at === "trash" ? orderFrom(trashSort) : lately ? { by: "date", back: false } : orderFrom(sort);
  /** As they were last: a thing listed again as it was stays the same one, so only what changed is drawn again. */
  const listed = useRef<Entry[]>([]);
  const held = useMemo(() => (listed.current = index ? sameItems(entriesIn(index, trash, place), listed.current) : []), [index, trash, place]);
  const sorts = sortsOf(index, place, query.trim(), held);
  // By name where a folder has no such order.
  const order = sortsOf(index, place, "", held).some((s) => s.value === chosen.by) ? chosen : { by: "name" as const, back: false };
  const filteringByName = !!query.trim();
  const search = useMemo(() => (index && filteringByName ? (place.at === "trash" ? trashSearch(index, trash) : entrySearch(index)) : undefined), [index, filteringByName, place.at, trash]);
  const all = useMemo(() => (!index ? [] : search ? search(query) : inOrder(index, held, order)), [index, search, query, held, order.by, order.back]);
  const facets = index ? facetsOf(index, place, query.trim()) : [];
  const entries = filters(filter) ? all.filter((e) => passes(facets, filter, e)) : all;
  // What is selected is one of the things here: one that moved away or was deleted is selected no more.
  const markedIds = useMemo(() => new Set(marked), [marked]);
  const there = markedIds.size ? entries.filter((e) => markedIds.has(e.id)) : [];
  // The gallery shows one thing large, so there it is one.
  const several = there.length > 1 && view !== "gallery" ? there : [];
  const selected = several.length ? "" : marked.length === 1 ? marked[0]! : (there[0]?.id ?? "");
  const picked = selected ? there.find((e) => e.id === selected) : undefined;
  const sameNames = useMemo(() => (index && filteringByName ? namesakes(index, entries) : undefined), [index, filteringByName, entries]);
  const inTrash = place.at === "trash";

  /** The Default view's tab each place was left on, by its address. */
  const tabAt = useRef(new Map<string, string[]>());
  /** How far each is still to be scrolled, as what is in it comes. */
  const toScroll = useRef<Scrolled>({ ...last.scrolled });
  /** How far down each list was left, and on which page where it is a table (listOf). */
  const leftAt = useRef(new Map<string, { down: number; page: number }>());
  /** The page that a list gone to was left on, until it is there. */
  const startsOn = useRef(0);
  /** A place's list: another view, page size, filter or order makes it another one. */
  const listOf = (place: Place, filter: Filter, lately: boolean) => JSON.stringify([view, perPage, sort, addressOf(place), filter, lately]);
  /** What a place is gone to for (`picked`), or else the folder they go out of, where it is listed. */
  const toSee = useRef({ id: "", picked: false });
  /** Another list or search has the same box to scroll: it starts at its top, or where that list was left. */
  function startAt(next: string, id = "", picked = false) {
    const [box] = scrollers().map(([, drawn]) => drawn);
    if (!query.trim()) leftAt.current.set(listOf(here, filter, lately), { down: box?.scrollTop ?? 0, page: page.at });
    const left = leftAt.current.get(next);
    toScroll.current = { pane: left?.down ?? 0 };
    // At once, as a table that turns to another page later is at its top again.
    setLeaf((startsOn.current = left?.page ?? 0));
    toSee.current = { id, picked };
  }
  function lookFor(text: string) {
    startAt(text.trim() ? "" : listOf(here, filter, lately));
    setQuery(text);
  }
  /** Shows a place, with nothing searched there and filtered as `asked`, or on the tab it was left on unless what is to be selected isn't in that. */
  function show(next: Place, select = "", asked?: ReturnType<typeof askedAt>) {
    if (view === "cards") tabAt.current.set(addressOf(here), filter.kind ?? []);
    const kind = (view === "cards" && tabAt.current.get(addressOf(next))) || [];
    const entry = select && index ? entryOf(index, select) : undefined;
    const to = asked?.filter ?? (kind.length && (!select || (entry && ofKind(kind, entry))) ? { kind } : NO_FILTER);
    const latest = !!asked?.lately;
    const list = listOf(next, to, latest);
    if (query || list !== listOf(here, filter, lately)) startAt(list, select || (here.at === "folder" && !samePlace(here, next) ? folderId(here.host, here.folder) : ""), !!select);
    setListed(settled);
    setHere((was) => (samePlace(was, next) ? was : next));
    setSelected(select);
    setQuery("");
    setFilter(to);
    setLately(latest);
  }
  /** Goes to a place: a step in the page's history. */
  function go(next: Place, select = "", asked?: ReturnType<typeof askedAt>) {
    if (!samePlace(here, next)) {
      travelled.current = true;
      history.pushState(null, "", addressOf(next));
    }
    show(next, select, asked);
  }
  // The address is the place's, and one that comes to a running Browse (a popstate, as Back's, or a link of Alto's) is where it goes.
  useEffect(() => {
    if (askedAt() || addressOf(here) !== addressOf(placeAt())) history.replaceState(null, "", addressOf(here));
  }, [here]);
  const follow = useRef(show);
  follow.current = show;
  useEffect(() => {
    const moved = () => {
      const asked = askedAt();
      travelled.current = true;
      follow.current(placeAt(), "", asked);
      if (asked) history.replaceState(null, "", "/");
    };
    addEventListener("popstate", moved);
    return () => removeEventListener("popstate", moved);
  }, []);

  useEffect(() => {
    if (!index || !coming.length) return;
    // By the id each was kept by: a file that moved since is listed under another.
    const found = new Map<string, FileEntry>();
    for (const id of coming) {
      const entry = entryOf(index, id);
      if (entry?.kind === "file") found.set(id, entry);
    }
    const waiting = isComing(index);
    if (!found.size && waiting) return;
    // One that is gone is forgotten, once everything answered.
    const left = allAnswered(index) ? [] : coming.filter((id) => !found.has(id));
    if (left.length !== coming.length) setComing(left);
    if (left.length && !waiting) setMissed(true);
    setBeside(({ tabs, shown }) => {
      const all = [...tabs];
      for (const e of found.values()) if (!all.some((t) => t.id === e.id)) all.push(e);
      const ids = [...new Set(shown.map((id) => found.get(id)?.id ?? id))];
      // One that isn't here by now isn't the one shown, also when it comes later.
      return { tabs: all, shown: waiting ? ids : ids.filter((id) => !id || all.some((t) => t.id === id)) };
    });
  }, [index, coming]);

  useLayoutEffect(() => {
    for (const [of, box] of scrollers()) {
      const to = toScroll.current[of];
      if (to === undefined || !box || !entries.length) continue;
      box[sideOf(of)] = to;
      if (box[sideOf(of)] >= to - 1 || (index && !isComing(index))) toScroll.current[of] = undefined;
    }
    // Heights are guessed until drawn, so as far down as before may be short of it. A table may have to turn to its page first.
    const { id, picked } = toSee.current;
    // They picked something else before it was there.
    if (picked && id !== selected) toSee.current.id = "";
    const row = view !== "gallery" && entries.some((e) => e.id === toSee.current.id) && document.querySelector(`.pane [data-id="${CSS.escape(id)}"]`);
    if (!row) return;
    const see = () => row.scrollIntoView({ block: "nearest", inline: "nearest" });
    see();
    // What is drawn only now may be taller than was guessed.
    requestAnimationFrame(() => requestAnimationFrame(see));
    if (index && !isComing(index)) toSee.current.id = "";
  });
  /** A tab's id as its file is listed now: a file made here gets another one once its host has it. */
  const idNow = (id: string) => {
    const tab = beside.tabs.find((t) => t.id === id);
    return tab ? nowOf(tab).id : id;
  };
  const had = useRef<Had>(null!);
  if (!had.current) {
    // How much there was to draw, on this device: the first drawing doesn't know yet who it is.
    const last = kept<Had & { at: Place["at"] }>("had");
    had.current = { ...HAD, ...last, here: last?.at === placeAt().at ? last.here : 0 };
  }
  if (index && !isComing(index)) had.current = { here: entries.length, kinds: byTab(entries).map(({ as, entries }) => ({ as, n: entries.length })), preview: picked?.kind === "file" && !!seenAt(index, picked.file), sandbox: picked?.kind === "app" && !!picked.app.sandbox };
  const size = perPage === "all" ? Number.MAX_SAFE_INTEGER : Number(perPage);
  const pages = Math.max(1, Math.ceil((index ? entries.length : had.current.here) / size));
  const page = { at: Math.min(leaf, pages - 1), of: pages, size };
  /** The page of the list that comes with a visit: it isn't the first one of another place or search. */
  const cameWith = useRef<number>(undefined);
  // Returning to a list restores its page. Changing the order or filter by hand starts on the first page.
  // What is newly selected is gone to, once it is listed: not one that stays selected as others are let go.
  const paged = { at: JSON.stringify([here, query, size, view]), by: JSON.stringify([order, filter]), seen: markedIds };
  const wasOn = useRef(paged);
  useLayoutEffect(() => {
    const { at, by, seen } = wasOn.current;
    const i = selected ? entries.findIndex((e) => e.id === selected) : -1;
    if (cameWith.current !== undefined) setLeaf(cameWith.current);
    else if (paged.at !== at) setLeaf(i < 0 ? startsOn.current : Math.floor(i / size));
    else if (paged.by !== by) setLeaf(startsOn.current);
    else if (i >= 0 && !seen.has(selected)) setLeaf(Math.floor(i / size));
    cameWith.current = undefined;
    if (paged.at !== at || paged.by !== by) startsOn.current = 0;
    if (there.length !== markedIds.size) {
      paged.seen = new Set(there.map((e) => e.id));
      for (const id of markedIds) if (seen.has(id)) paged.seen.add(id);
    }
    wasOn.current = paged;
  });
  const remember = useRef(() => {});
  remember.current = () => {
    keep("had", { ...had.current, at: place.at });
    theirs.keep(VISIT, {
      place: here,
      marked,
      query,
      filter,
      lately,
      tabs: [...beside.tabs.map((t) => idNow(t.id)), ...coming],
      shown: beside.shown.map(idNow),
      scrolled: Object.fromEntries(scrollers().map(([of, box]) => [of, toScroll.current[of] || (box?.[sideOf(of)] ?? 0)])),
      page: leaf,
    } satisfies Visit);
  };
  /** Puts a visit on the page, each part of it. */
  const put: { [Part in keyof Visit]: (to: Visit) => void } = {
    place: ({ place }) => setHere(place),
    marked: ({ marked }) => setMarked(marked),
    query: ({ query }) => setQuery(query),
    filter: ({ filter }) => setFilter(filter),
    lately: ({ lately }) => setLately(lately),
    tabs: ({ tabs }) => setComing(tabs),
    shown: ({ shown }) => setBeside({ tabs: [], shown }),
    scrolled: ({ scrolled }) => (toScroll.current = { ...scrolled }),
    page: ({ page }) => (cameWith.current = page),
  };
  const takeUp = (visit: Visit) => Object.values(put).forEach((part) => part(visit));
  // Signed out in another tab: the page goes on, without what they looked for.
  following.left = () => {
    takeUp(visitAt(here));
    theirs.keep(VISIT, undefined);
  };
  // Their last visit comes back, unless they have begun another one by now.
  following.known = (before) => {
    const visit = before<Visit>(VISIT);
    const begun = travelled.current || query || marked.length || filter !== NO_FILTER || beside.tabs.length || coming.length;
    if (!visit || begun) return remember.current();
    takeUp(takenUp(visit));
    theirs.keep(VISIT, visit);
  };
  useEffect(() => remember.current(), [here, marked, query, filter, lately, beside, coming, view, leaf, index]);
  useEffect(() => {
    const scrolled = () => remember.current();
    // The person's own scroll is not taken back.
    const theirs = () => {
      toScroll.current = {};
      toSee.current.id = "";
    };
    // Nor where their keys took them. A shortcut, such as a reload's, goes nowhere in the list.
    const keyed = (e: KeyboardEvent) => void (e.metaKey || e.ctrlKey || e.key === "F5" || theirs());
    document.addEventListener("scroll", scrolled, true);
    document.addEventListener("wheel", theirs, { passive: true });
    document.addEventListener("pointerdown", theirs, true);
    document.addEventListener("keydown", keyed, true);
    return () => {
      document.removeEventListener("scroll", scrolled, true);
      document.removeEventListener("wheel", theirs);
      document.removeEventListener("pointerdown", theirs, true);
      document.removeEventListener("keydown", keyed, true);
    };
  }, []);

  function up() {
    if (place.at !== "folder" || !place.folder || !index) return;
    go({ ...place, folder: index.folders.find((d) => d.host === place.host && d.id === place.folder)?.parent ?? "" }, folderId(place.host, place.folder));
  }

  function setOrder({ by, back }: Order) {
    setListed(settled);
    const next = back ? (`-${by}` as const) : by;
    if (inTrash) return setTrashSort(next as (typeof TRASH_SORTS)[number]);
    setLately(false);
    setSort(next);
  }

  function showKind(kind: string) {
    if (inTrash) go({ at: "library" }, "", { filter: kindOnly(NO_FILTER, kind), lately: false });
    else setFilter((was) => kindOnly(was, kind));
  }

  const dropTabs = (gone: (tab: FileEntry) => boolean) => setBeside((was) => without(was, gone));

  return {
    place,
    inTrash,
    query,
    setQuery: lookFor,
    entries,
    all,
    sameNames,
    selected,
    picked,
    several,
    marked,
    markedIds,
    setMarked,
    setSelected,
    view,
    setView,
    page,
    turnTo: setLeaf,
    perPage,
    setPerPage,
    columns,
    setColumns: (next: TableColumns) => (setColumns(next), keep("columns", next)),
    order,
    sorts,
    setOrder,
    filter,
    setFilter,
    choices: choicesIn(facets, all),
    gathered: gathers(place, query.trim()),
    go,
    showKind,
    up,
    find: (text: string) => (lookFor(text), setSelected("")),
    nowOf,
    dropTabs,
    tabs: beside.tabs,
    shown: beside.shown,
    had: had.current,
    coming: missed ? [] : coming,
    showTab: (id: string) => setBeside((was) => ({ ...was, shown: [id, ...was.shown.filter((x) => x !== id)] })),
    openHere: (entry: FileEntry) =>
      setBeside(({ tabs, shown }) => {
        const tab = tabs.find((t) => nowOf(t).id === entry.id);
        const { id } = tab ?? entry;
        return { tabs: tab ? tabs : [...tabs, entry], shown: [id, ...shown.filter((x) => x !== id)] };
      }),
    closeTab(id: string) {
      setComing((all) => all.filter((one) => one !== id));
      setBeside(({ tabs, shown }) => ({ tabs: tabs.filter((t) => t.id !== id), shown: shown.filter((one) => one !== id) }));
    },
  };
}
