// Start page for Artifacts: gallery, folder sidebar, live file listing, rename, move, and delete.
import { Delete02Icon, Edit02Icon, File02Icon, Folder01Icon, FolderTransferIcon, GridViewIcon, Layers01Icon, LeftToRightListBulletIcon, MoreHorizontalIcon, Search01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type AppFile, type LiveWorker } from "@alto-os/sdk";
import { ago } from "alto-ui/ago";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { findByName } from "alto-ui/find";
import { inTime, listFrame, listRow, visibleFirst } from "alto-ui/in-time";
import { onPageBack } from "alto-ui/on-page-away";
import { radioKeys } from "alto-ui/keys";
import { Dialog, Icon, IconButton, Item, Menu, Segments, Sidebar, SidebarItem, SidebarSection, Sub, Toasts, type Toast } from "alto-ui/kit";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useMinute } from "alto-ui/use-minute";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { Artifact } from "../backend/src/host";
import { cleanTitle, KINDS, titleProblem, type Kind } from "../shared/kinds";
import { check, CreateMenu, fromFile, KIND, kindOf, NewArtifact, type Draft, type Making } from "./create";
import { useFirstContent } from "../../shared/first-content";
import { Picture } from "./frame";

type Tab = Kind | "all";
const TABS: Tab[] = ["all", ...KINDS];
type View = "grid" | "list";
const VIEWS = [
  { value: "grid" as const, label: "Grid", icon: GridViewIcon },
  { value: "list" as const, label: "List", icon: LeftToRightListBulletIcon },
];

/** How many of the newest artifacts the sidebar lists. */
const RECENT = 30;

/** One of the person's artifacts on the start page: its file, the LiveWorker it is read through, and what it holds (null: nothing yet). `waiting`: it hasn't said yet, and never did before. */
export type Listed = { file: AppFile; worker?: LiveWorker; about?: Artifact | null; waiting?: boolean };
const key = (a: Listed) => a.file.address;
/** An unopened file can still have its default name. Keep any name the person chose, even "Artifacts (2)". */
const nameOf = ({ file, about }: Listed) => (about && !("named" in file && file.named) && /^Artifacts( \(\d+\))?$/.test(file.name) ? about.title : file.name);
/** When it last changed, for the order: as Alto has it, else as the artifact does. */
const changedAt = (a: Listed) => a.file.updatedAt ?? a.about?.at ?? 0;
/** It didn't say what it holds: not the same as holding nothing (`about` is null then). */
const unread = (a: Listed) => !!a.file.actor && !a.waiting && a.about === undefined;
const inOrder = (a: Listed, b: Listed) => changedAt(b) - changedAt(a) || nameOf(a).localeCompare(nameOf(b));

/** What the start page shows, as the person left it. `folder`: only what is in that folder of theirs. */
type Looking = { tab: Tab; view: View; query: string; folder?: string };

/** The artifacts, or one folder's: a name, a search and Create, the kinds, then each as a picture of itself or as a row. */
function Gallery({ artifacts, looking, look, onOpen, create, menu }: { artifacts: Listed[]; looking: Looking; look: (next: Partial<Looking>) => void; onOpen: (artifact: Listed) => void; create: ReactNode; menu: (artifact: Listed) => ReactNode }) {
  useMinute();
  const { tab, view, query, folder } = looking;
  const inFolder = folder === undefined ? artifacts : artifacts.filter((a) => a.file.folder === folder);
  const named = findByName(inFolder, query, nameOf);
  const shown = tab === "all" ? named : named.filter((a) => a.about?.kind === tab);
  const at = TABS.indexOf(tab);
  return (
    <main className="library">
      <div className="library-column">
        <header className="library-head">
          <div className="library-title">
            <h1>{folder === undefined ? <AppName /> : folder.split("/").at(-1)}</h1>
            <p>{folder === undefined ? "Everything your chats have made, in one place." : "A folder of yours."}</p>
          </div>
          <div className="library-tools">
            <label className="field library-search">
              <Icon name={Search01Icon} />
              <input role="searchbox" aria-label="Search artifacts" placeholder="Search artifacts" autoComplete="off" spellCheck={false} enterKeyHint="search" value={query} onChange={(e) => look({ query: e.target.value })} />
            </label>
            {create}
          </div>
        </header>
        <div className="library-bar">
          <div className="kinds" role="radiogroup" aria-label="Kind" onKeyDown={(e) => radioKeys(e, (i) => look({ tab: TABS[i]! }))}>
            {TABS.map((one, i) => (
              <button key={one} type="button" role="radio" tabIndex={i === at ? 0 : -1} aria-checked={one === tab} onClick={() => look({ tab: one })}>
                {one === "all" ? "All" : KIND[one].many}
              </button>
            ))}
          </div>
          <Segments label="View" value={view} options={VIEWS} onChange={(next) => look({ view: next })} />
        </div>
        {!shown.length ? (
          <div className="library-none">
            <p>
              {named.some((a) => a.waiting)
                ? "Loading…"
                : tab !== "all" && named.some(unread)
                  ? "Some artifacts couldn't be read, so their kind isn't known."
                : query.trim()
                  ? `Nothing here is named “${query.trim()}”.`
                  : tab !== "all"
                    ? `No ${KIND[tab].many.toLowerCase()} ${folder === undefined ? "yet" : "in this folder"}.`
                    : folder !== undefined
                      ? "Nothing in this folder."
                      : "Nothing here yet. Make one with Create, or open a new artifact and bring your agent in from Alto's top bar: what it makes shows up here."}
            </p>
          </div>
        ) : view === "grid" ? (
          <ul className="arts">
            {shown.map((a) => (
              <li key={key(a)} ref={listRow} data-list-address={key(a)} className="art">
                <Picture artifact={a} />
                <button type="button" className="art-name" onClick={() => onOpen(a)}>
                  {nameOf(a)}
                </button>
                {!a.waiting && <div className="art-more">{menu(a)}</div>}
              </li>
            ))}
          </ul>
        ) : (
          <ul className="art-rows">
            {shown.map((a) => (
              <li key={key(a)} ref={listRow} data-list-address={key(a)} className="art-row">
                <span className="art-kind">
                  <Icon name={a.about ? kindOf(a.about).icon : File02Icon} />
                </span>
                <span className="art-words">
                  <button type="button" className="art-name" onClick={() => onOpen(a)}>
                    {nameOf(a)}
                  </button>
                  <small>{[a.about ? kindOf(a.about).one : a.waiting ? "" : unread(a) ? "Couldn't be read" : "Empty", changedAt(a) ? ago(changedAt(a)) : ""].filter(Boolean).join(" · ")}</small>
                </span>
                {!a.waiting && <div className="art-more">{menu(a)}</div>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </main>
  );
}

/** The sidebar: all of them, the folders they are in, then the newest. On a phone it is a sheet, which a row picked there closes. */
function Places({ artifacts, folders, folder, onFolder, onOpen, menu }: { artifacts: Listed[]; folders: string[]; folder?: string; onFolder: (folder?: string) => void; onOpen: (artifact: Listed) => void; menu: (artifact: Listed) => ReactNode }) {
  const { closeSheet } = usePanels();
  const into = (to?: string) => (onFolder(to), closeSheet());
  return (
    <Sidebar
      label="Artifacts"
      nav={
        <SidebarItem icon={Layers01Icon} selected={folder === undefined} onClick={() => into()}>
          All artifacts
        </SidebarItem>
      }
    >
      {folders.length > 0 && (
        <SidebarSection label="Folders">
          {folders.map((f) => (
            <SidebarItem key={f} icon={Folder01Icon} selected={f === folder} onClick={() => into(f)}>
              {f}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
      {artifacts.length > 0 && (
        <SidebarSection label="Recents">
          {artifacts.slice(0, RECENT).map((a) => (
            <SidebarItem key={key(a)} onClick={() => (onOpen(a), closeSheet())} end={a.waiting ? undefined : menu(a)}>
              {nameOf(a)}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
    </Sidebar>
  );
}

/**
 * The person's artifacts: their files of this app, each asked what it holds, and shown as it answers. The rows keep their
 * places until all have. Read again when the page comes back in front, and after a change, which a read on its way may
 * have missed: the new one takes over from it.
 */
function useArtifacts(say: (e: unknown) => void): { artifacts?: Listed[]; failed?: string; reload: () => Promise<void> } {
  const [listed, setListed] = useState<{ artifacts?: Listed[]; failed?: string }>({});
  /** Keep the worker with the row. Replacing it would make the preview load its HTML again. */
  const last = useRef(new Map<string, Listed>());
  /** Only the latest directory request can replace the rows. Until it succeeds their previews still belong to the earlier read. */
  const requested = useRef<object>(undefined);
  const showing = useRef<object>(undefined);
  const reload = useCallback(async () => {
    const read = (requested.current = {});
    const over = () => showing.current !== read;
    try {
      const files = await alto.files.list();
      if (requested.current !== read) return;
      showing.current = read;
      const previous = last.current;
      const rows = files.map((file): Listed => (file.actor ? { ...(previous.get(file.actor) ?? { waiting: true }), file } : { file })).sort(inOrder);
      last.current = new Map(rows.flatMap((a) => (a.file.actor && !a.waiting ? [[a.file.actor, a] as const] : [])));
      const draw = () => !over() && setListed({ artifacts: [...rows] });
      const drawing = listFrame(draw);
      draw();
      await Promise.all(
        visibleFirst(rows).map(async (i) => {
          const { file } = rows[i]!;
          const actor = file.actor;
          if (!actor) return;
          let row: Listed;
          // Each has only so long (alto-ui/in-time): the order waits for all of them.
          try {
            row = await inTime(
              (async () => {
                const worker = previous.get(actor)?.worker ?? (await alto.liveWorkers.open(actor));
                if (over()) return { file };
                return { file, worker, about: await worker.call<Artifact | null>("about") };
              })(),
            );
          } catch {
            // One that can't be asked, or doesn't answer, is still listed: as the list last had it, else by its name.
            row = { ...previous.get(actor), file };
          }
          if (over()) return;
          last.current.set(actor, row);
          rows[i] = row;
          drawing.soon();
        }),
      );
      drawing.stop();
      if (over()) return;
      rows.sort(inOrder);
      draw();
    } catch (e) {
      if (requested.current === read) setListed((now) => (now.artifacts ? (say(e), now) : { failed: errorText(e) }));
    } finally {
      if (requested.current === read) requested.current = undefined;
      if (!over()) showing.current = undefined;
    }
  }, [say]);
  useEffect(() => {
    void reload();
    const off = onPageBack(() => !requested.current && !showing.current && void reload());
    return () => {
      requested.current = showing.current = undefined;
      off();
    };
  }, [reload]);
  return { ...listed, reload };
}

export function Start() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const say = useCallback((e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]), []);
  const { artifacts, failed, reload } = useArtifacts(say);
  useFirstContent(artifacts ? (artifacts.length ? "ready" : "empty") : failed ? "failed" : undefined);
  const [looking, setLooking] = useState<Looking>({ tab: "all", view: "grid", query: "" });
  const [making, setMaking] = useState<Making>();
  const shown = useRef(making);
  shown.current = making;
  /** `filed`: the name the file took from this dialog, where the title may not have. */
  const [naming, setNaming] = useState<{ open: boolean; artifact?: Listed; name: string; filed?: string }>({ open: false, name: "" });
  const sending = useRef(false);

  /** One at a time: a second press while Alto answers would send it twice. Then the list is read again. Whether it was done. */
  async function once(work: () => Promise<unknown>): Promise<boolean> {
    if (sending.current) return false;
    sending.current = true;
    try {
      await work();
      return true;
    } catch (e) {
      // Their own no to Alto's question is no problem.
      if (!(e instanceof CloudError && e.code === "cancelled")) say(e);
      return false;
    } finally {
      sending.current = false;
      void reload();
    }
  }
  const open = (artifact: Listed) => void alto.files.open(artifact.file.address).catch(say);
  /** The file made for an artifact it wasn't confirmed to hold. */
  const begun = useRef<{ same: string; id: string }>(undefined);
  /** A new file that holds `draft`, opened in its own tab, unless another New is open by then than the `form` it was sent from. */
  const make = (draft: Draft, form?: Making) =>
    once(async () => {
      check(draft);
      // The same one tried again goes in the file made for it before.
      const same = JSON.stringify(draft);
      const id = begun.current?.same === same ? begun.current.id : (await alto.liveWorkers.create("Artifacts", { title: draft.title })).id;
      begun.current = { same, id };
      await (await alto.liveWorkers.open(id)).call("fill", draft.title, draft.kind, draft.html);
      begun.current = undefined;
      if (form && shown.current && shown.current !== form) return;
      if (form) setMaking(undefined);
      const made = (await alto.files.list()).find((f) => f.actor === id);
      if (!made) throw new Error(`${draft.title} was made, but didn't open. Find it in your files.`);
      await alto.files.open(made.address);
    });
  const rename = (e: FormEvent) => {
    e.preventDefault();
    const { artifact, name, filed } = naming;
    if (!artifact || !name.trim()) return;
    // The name it was shown with may be one the file can't have.
    if (filed === undefined && name.trim() === nameOf(artifact)) return setNaming((now) => ({ ...now, open: false }));
    void once(async () => {
      const problem = titleProblem(name);
      if (problem) throw new Error(problem.message);
      // The file and its artifact have one name.
      const named = await alto.files.rename(artifact.file.address, cleanTitle(name), { from: filed ?? artifact.file.name });
      // Tried again after the title's call failed, the file is called this already, and Alto refuses the old name.
      setNaming((now) => (now.artifact === artifact ? { ...now, filed: named } : now));
      if (artifact.about) await artifact.worker?.call("rename", named);
      setNaming((now) => (now.artifact === artifact ? { ...now, open: false } : now));
    });
  };

  if (!artifacts)
    return (
      <div className="alone" role={failed && "alert"}>
        <p>{failed}</p>
        {failed && (
          <button type="button" className="outline-btn" onClick={() => void reload()}>
            Try again
          </button>
        )}
      </div>
    );

  const folders = [...new Set(artifacts.map((a) => a.file.folder).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  // A folder with nothing left in it gives its place back to all of them.
  const folder = looking.folder !== undefined && folders.includes(looking.folder) ? looking.folder : undefined;
  const menu = (artifact: Listed) => (
    <Menu label={nameOf(artifact)} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
      <Item icon={Edit02Icon} onSelect={() => setNaming({ open: true, artifact: { ...artifact }, name: nameOf(artifact) })}>
        Rename
      </Item>
      {folders.length > 0 && (
        <Sub icon={FolderTransferIcon} label="Move to">
          <Item icon={Layers01Icon} checked={!artifact.file.folder} onSelect={() => void once(() => alto.files.move(artifact.file.address, "", { from: artifact.file.name }))}>
            No folder
          </Item>
          {folders.map((f) => (
            <Item key={f} icon={Folder01Icon} checked={artifact.file.folder === f} onSelect={() => void once(() => alto.files.move(artifact.file.address, f, { from: artifact.file.name }))}>
              {f}
            </Item>
          ))}
        </Sub>
      )}
      {/* Alto asks before it deletes, in its own words for what Delete does to this file. */}
      <Item icon={Delete02Icon} onSelect={() => void once(() => alto.files.delete(artifact.file.address, { from: artifact.file.name }))}>
        Delete
      </Item>
    </Menu>
  );

  return (
    <>
      <Panels
        headers={{
          left: (
            <span>
              <AppName />
            </span>
          ),
        }}
        sizes={{ left: ["15rem", "10rem", "24rem"] }}
        left={<Places artifacts={artifacts} folders={folders} folder={folder} onFolder={(to) => setLooking((now) => ({ ...now, folder: to }))} onOpen={open} menu={menu} />}
      >
        <Gallery
          artifacts={artifacts}
          looking={{ ...looking, folder }}
          look={(next) => setLooking((now) => ({ ...now, ...next }))}
          onOpen={open}
          menu={menu}
          create={<CreateMenu onKind={(kind) => setMaking({ kind })} onFile={(file) => void fromFile(file).then(make, say)} />}
        />
      </Panels>
      <NewArtifact making={making} onClose={() => setMaking(undefined)} onMake={(draft) => make(draft, making)} />
      <Dialog
        open={naming.open}
        onOpenChange={(next) => setNaming((now) => ({ ...now, open: next }))}
        title={`Rename ${naming.artifact ? nameOf(naming.artifact) : "this artifact"}`}
        foot={
          <>
            <button type="button" className="outline-btn" onClick={() => setNaming((now) => ({ ...now, open: false }))}>
              Cancel
            </button>
            <button type="submit" form="name-artifact" className="solid-btn" disabled={!naming.name.trim()}>
              Rename
            </button>
          </>
        }
      >
        <form id="name-artifact" onSubmit={rename}>
          <label className="panel-named">
            <span>Name</span>
            <span className="field">
              <input autoComplete="off" value={naming.name} onChange={(e) => setNaming((now) => ({ ...now, name: e.target.value }))} />
            </span>
          </label>
        </form>
      </Dialog>
      <Toasts toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}
