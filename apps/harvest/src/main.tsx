// Harvest's page: the file's items, for a person to triage, by source: Review (the findings and ideas agents post,
// newest first, as always), Errors and Perf (nomOS's error cases and slow-frame groups, one item each). An error or
// perf source opens on its dashboard: its counts by status, what's open (most severe, then most recently seen), what
// came back, and what's parked, with why and until when. Each item's first line is its title; the rest folds under
// it, with its history. Every triage says why: Park, Kill and putting an item back in New ask for a reason first, and
// Fixed (errors and perf) asks where. An item an agent left elsewhere (needs you, in progress, fixed) goes back to New
// with its answer. Only the owner and editors get these buttons. The last reason (a person's, or an agent's from
// harvest mark, with its links) shows under the item. Everything is read from and written to the file's LiveWorker;
// nothing is kept here. The page is live: the file's head moves with every change (Statewire, as the baseline app's
// page syncs), and the page reads what it shows again; a toast says when the file can't be reached.
// Drawn with alto-ui, as nomOS and the Board are: quiet.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Button, CommandLine } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { Notice } from "alto-ui/kit/notice";
import { Toasts } from "alto-ui/kit/toasts";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useCanWrite } from "alto-ui/live";
import { useStatewire } from "statewire";
import { useCliLogin } from "../../shared/cli-login";
import { showApp } from "../../shared/show-app";
import type { Dashboard, Item, Page, Source, State } from "../backend/src/model";
import { ItemRow, type Asking } from "./item-row";
import { FILTERS, Overview, savedView, saveView, ViewHeader, type View } from "./views";

let worker: LiveWorker | undefined;
async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await worker!.fetch(path, init);
  const body = (await res.json().catch(() => null)) as (T & { error?: string; message?: string }) | null;
  if (!res.ok) throw new Error(body?.message ?? `Harvest answered ${res.status}.`);
  // A write is answered once it is saved: its answer cut off is no failure.
  if (!body && !init.method) throw new Error("Harvest's answer didn't arrive whole.");
  return body as T;
}

/** The field that is open: an item's, for the state it would go to. */
type Field = Omit<Asking, "note">;
/** What is typed under an item: a reason, and Fixed's link. */
type Typed = { reason?: string; link?: string };
const listsOf = ({ open, back, parked }: Dashboard) => [open, back, parked];
const placeIn = (list: Item[], id: string) => list.findIndex((item) => item.id === id);
const fieldOf = (to: State) => (to === "fixed" ? "link" : "reason");

function Harvest({ noFile }: { noFile?: ReactNode }) {
  const [start] = useState(savedView);
  const [source, setSource] = useState<Source>(start.source);
  const [view, setView] = useState<View>(start.view);
  /** A tab's items, and how many pages of them were read (`read`). */
  const [page, setPage] = useState<Page & { read: number }>();
  const [board, setBoard] = useState<Dashboard>();
  /** The source and view that `page` or `board` was read for: another's stays on screen while this one's comes. */
  const [readFor, setReadFor] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  /** Items read whole (their whole text and history), on opening one. */
  const [whole, setWhole] = useState<ReadonlyMap<string, Item>>(new Map());
  /** What an item's row says went wrong, by `read <id>` where it didn't load and `triage <id>` where that was refused. */
  const [failed, setFailed] = useState<ReadonlyMap<string, string>>(new Map());
  /** The open field, and what's typed so far, by item. */
  const [{ asking, typed }, setForm] = useState<{ asking?: Field; typed: Readonly<Record<string, Typed>> }>({ typed: {} });
  const shown = useRef({ source, view });
  /** How many pages of the tab are wanted, the one Older is reading too: a reload reads as many, so Older's items stay. */
  const pages = useRef(1);
  /** The newest read of the tab, and of each item whole: an answer to an older one is dropped, never shown over it. */
  const loads = useRef(0);
  const wholeLoads = useRef(new Map<string, number>());
  /** Items whose triage is on its way: one at a time each, so a later choice never lands before an earlier one. */
  const sending = useRef(new Set<string>());
  const [, setSent] = useState(0);
  /** The item whose field is open: for a read that answers later. */
  const askedOf = useRef<string>(undefined);
  askedOf.current = asking?.id;
  /** That item as last listed, and its place in each list of `of`, -1 where it had none as the field opened (rowStays). */
  const row = useRef<{ id: string; of: string; item: Item; at: number[] }>(undefined);
  // Without a file (opening failed) no items load, so no row asks.
  const canEdit = useCanWrite(worker);

  const counts = view === "overview" ? board?.counts : page?.counts;
  const sources = (view === "overview" ? board : page)?.sources;
  const failedAs = (what: `${"read" | "triage"} ${string}`, text?: string) =>
    setFailed((m) => {
      const n = new Map(m);
      if (text === undefined) n.delete(what);
      else n.set(what, text);
      return n;
    });

  /** A state's items of a source: most severe first for errors and perf, newest first for review. */
  const itemsPath = (s: Source, state: State, before?: number) => `/items?state=${state}&source=${s}${s === "review" ? "" : "&sort=severity"}${before !== undefined ? `&before=${before}` : ""}`;

  /** The lists as they are drawn: an item's row stays where it is while its field is open, so that what is being typed keeps its field, whatever its lists are by now. */
  function rowStays(lists: Item[][]): Item[][] {
    const of = `${source} ${view}`;
    const id = asking?.id;
    if (row.current?.id !== id || row.current?.of !== of) row.current = undefined;
    if (!id || readFor !== of) return lists;
    const now = lists.map((list) => placeIn(list, id));
    const listed = lists.flat().find((item) => item.id === id);
    if (!row.current && !listed) return lists;
    const was = (row.current ??= { id, of, item: listed!, at: now });
    if (listed) was.item = listed;
    was.at = was.at.map((at, i) => (at < 0 || now[i]! < 0 ? at : now[i]!));
    const item = listed ?? whole.get(id) ?? was.item;
    return lists.map((list, i) => (was.at[i]! < 0 ? list.filter((it) => it.id !== id) : now[i]! < 0 ? list.toSpliced(was.at[i]!, 0, item) : list));
  }

  /** Reads the tab again, every page wanted. Only this clears `problem`: then all that shows is as it is now. */
  async function load(s: Source, v: View) {
    const n = ++loads.current;
    let lists: Item[][];
    if (v === "overview") {
      const d = await call<Dashboard>(`/dashboard?source=${s}`);
      if (n !== loads.current || shown.current.source !== s || shown.current.view !== v) return;
      setBoard(d);
      lists = listsOf(d);
    } else {
      let p = { ...(await call<Page>(itemsPath(s, v))), read: 1 };
      while (p.read < pages.current && p.next !== undefined) {
        const more = await call<Page>(itemsPath(s, v, p.next));
        p = { ...more, items: [...p.items, ...more.items], read: p.read + 1 };
      }
      if (n !== loads.current || shown.current.source !== s || shown.current.view !== v) return;
      setPage(p);
      lists = [p.items];
    }
    setReadFor(`${s} ${v}`);
    setProblem(undefined);
    // An item open stays whole as it changes: its history grows. One that is in no list any more, with its field open, is read too.
    const asked = askedOf.current;
    for (const id of new Set(asked && lists.every((list) => placeIn(list, asked) < 0) ? [...open, asked] : open)) void loadWhole(id);
  }

  async function show(s: Source, v: View) {
    if (s !== shown.current.source || v !== shown.current.view) pages.current = 1;
    shown.current = { source: s, view: v };
    setSource(s);
    setView(v);
    saveView(s, v);
    try {
      await load(s, v);
    } catch (e) {
      setProblem(errorText(e));
    }
  }

  useEffect(() => {
    if (worker) void show(start.source, start.view);
  }, []);

  const reload = () => void load(shown.current.source, shown.current.view).catch((e: unknown) => setProblem(errorText(e)));

  async function older() {
    if (page?.next === undefined || view === "overview") return;
    const s = source;
    const v = view;
    const elsewhere = () => shown.current.source !== s || shown.current.view !== v;
    // The list read again meanwhile (a change heard): this page goes on from the older list, so the pages are read
    // again, one more of them, against the list as it is now.
    const n = loads.current;
    // Wanted from here on, also when this read fails: the next one of the list brings it.
    pages.current = page.read + 1;
    try {
      // The list may be behind: all of it again, with the older page.
      if (problem) return await load(s, v);
      const more = await call<Page>(itemsPath(s, v, page.next));
      if (elsewhere()) return;
      if (n !== loads.current) return await load(s, v);
      // A read that began before this one and is through has this page.
      setPage((now) => (now === page ? { ...more, items: [...page.items, ...more.items], read: page.read + 1 } : now));
    } catch (e) {
      if (!elsewhere()) setProblem(errorText(e));
    }
  }

  async function loadWhole(id: string) {
    const n = (wholeLoads.current.get(id) ?? 0) + 1;
    wholeLoads.current.set(id, n);
    try {
      const item = await call<Item>(`/items/${encodeURIComponent(id)}`);
      if (wholeLoads.current.get(id) !== n) return;
      setWhole((m) => new Map(m).set(id, item));
      failedAs(`read ${id}`);
    } catch (e) {
      if (wholeLoads.current.get(id) === n) failedAs(`read ${id}`, errorText(e));
    }
  }

  async function triage(item: Item, to: State, note?: string) {
    // Fixed says where: its one link, and a note saying so.
    const mark = to === "fixed" && note ? { state: to, note: `Fixed in ${note}`, links: [note] } : { state: to, ...(note && { note }) };
    if (sending.current.has(item.id)) return;
    sending.current.add(item.id);
    setSent((x) => x + 1);
    try {
      try {
        await call(`/items/${encodeURIComponent(item.id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(mark) });
      } catch (e) {
        return failedAs(`triage ${item.id}`, errorText(e));
      }
      failedAs(`triage ${item.id}`);
      // The field closes, and what was typed there goes, only if it still holds what was sent and no other button of the item was pressed: words typed since stay.
      setForm((f) => {
        const { [item.id]: was, ...others } = f.typed;
        const here = f.asking?.id === item.id;
        return was?.[fieldOf(to)]?.trim() !== note || (here && f.asking?.to !== to) ? f : { asking: here ? undefined : f.asking, typed: others };
      });
      // It is saved: a list that can't be read again is said above it.
      await load(shown.current.source, shown.current.view).catch((e: unknown) => setProblem(errorText(e)));
    } finally {
      sending.current.delete(item.id);
      setSent((x) => x + 1);
    }
  }

  /** A button asks why first, with what was typed for it before. Pressing the state it is in puts it back in New. */
  function choose(item: Item, state: State) {
    // What was refused was the choice before.
    failedAs(`triage ${item.id}`);
    const to: State = item.state === state ? "new" : state;
    setForm((f) => ({ ...f, asking: f.asking?.id === item.id && f.asking.to === to ? undefined : { id: item.id, to } }));
  }
  const type = ({ id, to }: Field, text: string, closing?: true) =>
    setForm((f) => ({ asking: closing ? undefined : f.asking, typed: { ...f.typed, [id]: { ...f.typed[id], [fieldOf(to)]: text } } }));

  const toggle = (id: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (!n.delete(id)) {
        n.add(id);
        void loadWhole(id);
      }
      return n;
    });

  const renderItem = (item: Item) => {
    const isOpen = open.has(item.id);
    const itemAsking = asking?.id === item.id ? { ...asking, note: typed[item.id]?.[fieldOf(asking.to)] ?? "" } : undefined;
    return (
      <ItemRow
        key={item.id}
        item={item}
        isOpen={isOpen}
        read={isOpen ? whole.get(item.id) : undefined}
        canEdit={canEdit}
        error={[...new Set([failed.get(`read ${item.id}`), failed.get(`triage ${item.id}`)])].filter(Boolean).join(" ") || undefined}
        asking={itemAsking}
        sending={sending.current.has(item.id)}
        onToggle={toggle}
        onLoadWhole={(id) => void loadWhole(id)}
        onChoose={choose}
        onAskingNote={(note) => asking && type(asking, note)}
        onSend={(it, to, note) => void triage(it, to, note)}
        onCancelAsking={() => asking && (type(asking, "", true), failedAs(`triage ${asking.id}`))}
      />
    );
  };

  const note = (text: ReactNode) => <p className="py-6 text-center text-muted-foreground">{text}</p>;
  let body: ReactNode = null;
  // With no file, why not is the open's answer, which a Try again changes.
  if (!worker) body = <div className="py-6 text-center text-muted-foreground">{noFile}</div>;
  else if (problem && readFor !== `${source} ${view}`) body = note(problem);
  else if (view === "overview" && board) {
    const [open, back, parked] = rowStays(listsOf(board)) as [Item[], Item[], Item[]];
    body = <Overview dashboard={{ ...board, open, back, parked }} onShow={(s, v) => void show(s, v)} renderItem={renderItem} />;
  } else if (view !== "overview" && page) {
    const items = rowStays([page.items])[0]!;
    body = (
      <>
        {items.length ? items.map(renderItem) : note(FILTERS.find((f) => f.state === view)!.empty)}
        {page.next !== undefined && readFor === `${source} ${view}` && (
          <Button variant="link" className="mx-auto mt-4 flex" onClick={() => void older()}>
            Older
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="text-body">
      <ViewHeader source={source} view={view} counts={counts} sources={sources} onShow={(s, v) => void show(s, v)}>
        {worker && <Live worker={worker} onChange={reload} />}
      </ViewHeader>
      <main aria-live="polite" className="mx-auto max-w-3xl px-gutter pt-1 pb-6">
        {problem && body && readFor === `${source} ${view}` && note(problem)}
        {body}
      </main>
      {worker && <HowAgentsPost worker={worker} />}
    </div>
  );
}

/**
 * The file's head over Statewire: each change moves it, and `onChange` reads what the page shows again. While the
 * stream is down, a toast says so: what's shown may be behind (triage goes over REST, so nothing waits to save).
 */
function Live({ worker, onChange }: { worker: LiveWorker; onChange: () => void }) {
  const [transport] = useState(() => cloudTransport<{ head: number }>(worker));
  const { state, connection } = useStatewire<{ head: number } | undefined>({ transport });
  const head = state?.head;
  const heard = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (head === undefined) return;
    const was = heard.current;
    heard.current = head;
    // The first head too: a change between the first read and the stream's start shows without waiting for another.
    if (head !== was) onChange();
  }, [head]);
  return <Toasts connection={connection} canEdit={false} />;
}

/**
 * How agents post: the harvest CLI, which the app publishes beside its DID document (manifest alto.cli), and the one
 * line that installs it and signs it in to this file by its address (useCliLogin); or any MCP client, at the
 * file's address plus /mcp.
 */
function HowAgentsPost({ worker }: { worker: LiveWorker }) {
  const how = useCliLogin(worker, "harvest");
  if (how === undefined) return null;
  return (
    <footer className="mx-auto flex max-w-3xl flex-col gap-2 px-gutter pt-4 pb-8 text-meta text-muted-foreground">
      <p>Agents post with the harvest CLI. In a terminal (Node 22.18 or newer), run</p>
      {how?.failed !== undefined ? <Notice tone="problem" title="Couldn't read this file's address" action={how.retry && { label: "Try again", run: how.retry }}>{how.failed}</Notice> : how ? <CommandLine line={how.line} /> : <p>This file has no address on its host yet, so the command can't name it.</p>}
      <p>
        It installs harvest in ~/.local/bin and signs it in to this file: open the link it prints and approve. Then harvest "&lt;text&gt;" posts, or harvest - posts stdin.
      </p>
      {how?.address && (
        <p>
          MCP clients: <code className="font-mono [overflow-wrap:anywhere] select-all">{how.address}/mcp</code>
        </p>
      )}
    </footer>
  );
}

showApp(
  "Harvest",
  "Open a Harvest file from Alto's Home.",
  (opened) => {
    worker = opened;
    return <Harvest key="file" />;
  },
  (why) => <Harvest noFile={why} />,
  { Button, className: "mt-4" },
);
