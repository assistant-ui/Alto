import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { ago } from "appos-ui/ago";
import { getApp, onAppsChanged, type InstalledApp } from "../lib/apps";
import { loadOwnFiles, startList, type Own } from "../lib/app-files";
import { useAccount } from "../lib/cloud";
import { DEVICE, deleteFile, deleteKind, deleteQuestion, hostLabel, liveFileForLiveWorker, loadAllFiles, newFromDialog, openHomeFile, shareOf, type HomeFile } from "../lib/files";
import { renameFile } from "../lib/files-app";
import { ConfirmDialog, Menu, useSheet, type MenuItem } from "../components/HomeSheets";
import { onLiveFilesChanged } from "../lib/live-files";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import { canMakeOnHosts, classesOf, lastPlace, newHosts, pickFiles } from "../lib/picker";
import { OPEN_SHARE, eraseAppData, markOpenStart } from "../lib/sandbox";
import { appManifest } from "../lib/hosted";
import { closeTab, replaceTab, setTabInfo } from "../lib/tabs";
import { renameScreen } from "../lib/windows";
import { tabAt } from "../lib/file-addresses";
import { startAppId } from "../lib/tab-ids";
import "./start.css";

/** All files gets a filter past this many. */
const FILTER_FROM = 10;

const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Where New makes a file: the host the person last made or picked one of the app's files on, else the default; this device for an app without LiveWorkers or a host. */
async function newPlace(app: InstalledApp): Promise<string> {
  if (app.remote || !classesOf(app).length || !(await canMakeOnHosts())) return DEVICE;
  return lastPlace(app.bundleId)?.host ?? newHosts()[0];
}

/**
 * An app's start page (apps/examples/gallery/docs/01-spec/01-app-files.md, "Apps and files"): what an app that makes
 * files opens on from Home or Apps when none of its files is open, so opening an app never makes a file by itself. The
 * shell draws it, so apps need nothing: the app, one New button (the shell's New dialog), and one list of every file
 * of the app on every host and here, newest first, its home file first. Open… (the shell's picker) shows only for an
 * app that opens several files at once. Picking or making one turns this tab into the file, in its place.
 */
export function StartPane({ id, active, side }: { id: string; active: boolean; side?: boolean }) {
  const appId = startAppId(id);
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  const [own, setOwn] = useState<Own[] | undefined>(undefined);
  const [listError, setListError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const [relist, setRelist] = useState(0);
  const account = useAccount();
  const navigate = useNavigate();
  const pane = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const read = () => void getApp(appId).then((a) => setApp(a ?? null));
    read();
    return onAppsChanged(read);
  }, [appId]);

  useEffect(() => {
    if (!app) return;
    setTabInfo(id, {
      name: app.name,
      icon: app.icon,
      appKey: app.key,
      title: `${app.name}\nPick a file, or make one`,
    });
  }, [id, app]);

  // A late Store icon changes the record, but the same build still lists the same files.
  const build = app?.bundleHash ?? app;
  const user = account.status === "signed-in" ? account.user.id : account.status;
  useEffect(() => {
    if (!app) return;
    let run = 0;
    const load = () => {
      const mine = ++run;
      void Promise.all([loadOwnFiles(app), newPlace(app)]).then(
        ([files, place]) => {
          if (mine !== run) return;
          setOwn(files);
          setWhere(place);
          setListError(null);
        },
        (e) => mine === run && setListError(why(e)),
      );
    };
    load();
    const offFiles = onLiveFilesChanged(load);
    const offHosts = onHostsChanged(load);
    return () => {
      run++;
      offFiles();
      offHosts();
    };
  }, [app?.id, app?.bundleUrl, build, user, relist]);

  const description = useMemo(() => (app ? appManifest(app).description : undefined), [app]);
  const all = useMemo(() => startList(own ?? []), [own]);
  const q = filter.trim().toLowerCase();
  const shown = all.length > FILTER_FROM && q ? all.filter((o) => [o.entry.name, o.entry.folder].some((s) => s.toLowerCase().includes(q))) : all;

  // Shown: the home file has focus, else the first file, so Enter opens it.
  const focused = useRef(false);
  useEffect(() => {
    if (!active || !own || focused.current || busy) return;
    if (pane.current?.contains(document.activeElement) || document.querySelector("dialog[open]")) return;
    focused.current = true;
    (pane.current?.querySelector<HTMLElement>(".start-row[data-home]") ?? pane.current?.querySelector<HTMLElement>(".start-row"))?.focus({ preventScroll: true });
  }, [active, own, busy]);

  /** This tab becomes the file, where it is: its tab, the side window, the URL. */
  const become = (file: string) => {
    markOpenStart();
    renameScreen(id, file);
    replaceTab(id, file);
    if (tabAt(window.location.pathname)?.id === id) navigate(`/apps/${file}`, { replace: true });
  };

  const run = (open: () => Promise<string | null>) => {
    setBusy(true);
    setFailed(null);
    open().then(
      (file) => (file ? become(file) : setBusy(false)),
      (e) => {
        setFailed(why(e));
        setBusy(false);
      },
    );
  };

  const newOne = (a: InstalledApp) => run(() => newFromDialog(a));
  const openOne = (a: InstalledApp) =>
    run(async () => {
      const picked = await pickFiles(a, { multiple: a.multiple === true });
      if (!picked) return null;
      return picked.workspace ?? liveFileForLiveWorker(a, picked.ids[0]);
    });

  // Up and Down move through the files.
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const rows = [...(pane.current?.querySelectorAll<HTMLElement>(".start-row") ?? [])];
    const at = rows.indexOf(document.activeElement as HTMLElement);
    if (at < 0) return;
    e.preventDefault();
    rows[Math.min(Math.max(at + (e.key === "ArrowDown" ? 1 : -1), 0), rows.length - 1)]?.focus();
  };

  // A file's menu (a right-click, or its ⋯): Rename, Delete.
  const [menu, setMenu] = useState<{ label: string; items: MenuItem[]; x: number; y: number } | null>(null);
  const [confirm, setConfirm] = useState<{ title: string; text: string; action: string; run: () => Promise<void> } | null>(null);
  const [renaming, setRenaming] = useState<HomeFile | null>(null);
  const [rowError, setRowError] = useState<{ key: string; message: string } | null>(null);

  async function askDelete(f: HomeFile) {
    setRowError(null);
    const del = async () => {
      try {
        await deleteFile(f, eraseAppData);
        setRelist((n) => n + 1);
      } catch (e) {
        setRowError({ key: f.key, message: why(e) });
      }
    };
    const ask = await deleteQuestion(f);
    if (!ask) return void del();
    if ("refused" in ask) return setRowError({ key: f.key, message: ask.refused });
    setConfirm({ ...ask, run: del });
  }

  const fileMenu = (f: HomeFile, x: number, y: number) =>
    setMenu({ label: f.title, x, y, items: fileMenuItems(f, () => setRenaming(f), () => void askDelete(f), true) });

  const row = (o: Own, meta: (string | false | undefined)[], when: number | undefined) => (
    <li key={o.entry.address} className="start-row-item">
      <button
        type="button"
        className="start-row"
        data-home={o.file.home ? "" : undefined}
        disabled={busy}
        onClick={() => run(() => openHomeFile(o.file))}
        onContextMenu={(e) => {
          e.preventDefault();
          fileMenu(o.file, e.clientX, e.clientY);
        }}
      >
        <span className="start-row-text">
          <span className="start-row-name">{o.entry.name}</span>
          <span className="start-row-meta">{meta.filter(Boolean).join(" · ")}</span>
        </span>
        {o.file.home && <span className="start-home">Home</span>}
        {when !== undefined && <span className="start-row-when">{ago(when)}</span>}
      </button>
      <button
        type="button"
        className="ghost start-row-more"
        aria-label={`More for ${o.entry.name}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          fileMenu(o.file, r.right - 160, r.bottom + 4);
        }}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
          <circle cx="3" cy="8" r="1.5" fill="currentColor" />
          <circle cx="8" cy="8" r="1.5" fill="currentColor" />
          <circle cx="13" cy="8" r="1.5" fill="currentColor" />
        </svg>
      </button>
      {rowError?.key === o.file.key && (
        <p className="error start-row-error" role="alert">
          {rowError.message}
        </p>
      )}
    </li>
  );

  return (
    <div ref={pane} className={`app-pane start-pane${active ? " active" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active} onKeyDown={onKeyDown}>
      {app === null ? (
        <div className="app-message">
          <p>This app is no longer here.</p>
          <Link className="ghost" to="/" onClick={() => closeTab(id)}>
            Close tab
          </Link>
        </div>
      ) : (
        app && (
          <div className="start" aria-label={app.name} role="region">
            <header className="start-head">
              <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
              <div className="start-title">
                <h1>{app.name}</h1>
                {description && <p className="start-desc">{description}</p>}
              </div>
              {/* New (and Open…) on the title's row, at its end. */}
              <div className="start-actions">
                <button type="button" className="start-new" disabled={busy} onClick={() => newOne(app)}>
                  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden>
                    <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                  New
                </button>
                {app.multiple === true && !!own?.length && !app.remote && classesOf(app).length > 0 && (
                  <button type="button" className="start-secondary" disabled={busy} onClick={() => openOne(app)}>
                    Open…
                  </button>
                )}
              </div>
            </header>
            {failed && (
              <p className="error start-error" role="alert">
                {failed}
              </p>
            )}
            {listError ? (
              <div className="start-error" role="alert">
                <p className="error">Couldn't list the files: {listError}</p>
                <button type="button" className="ghost" onClick={() => setRelist((n) => n + 1)}>
                  Try again
                </button>
              </div>
            ) : !own ? (
              <p className="start-empty" role="status">
                Loading files…
              </p>
            ) : own.length === 0 ? (
              <p className="start-empty">No files yet. Tap New to make one; it’s stored {where === DEVICE ? "on this device" : `in ${hostLabel(where ?? DEVICE)}`}.</p>
            ) : (
              <section className="start-section" aria-labelledby={`${id}-files`}>
                <div className="start-section-head">
                  <h2 id={`${id}-files`}>{all.length === 1 ? "1 file" : `${all.length} files`}</h2>
                  {all.length > FILTER_FROM && <input type="search" className="start-filter" placeholder="Filter…" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />}
                </div>
                {shown.length ? (
                  <ul className="start-rows" aria-label="Files">
                    {shown.map((o) => row(o, [o.entry.host, o.entry.folder, o.entry.shared && "Shared"], o.entry.openedAt ?? o.entry.updatedAt))}
                  </ul>
                ) : (
                  <p className="start-empty">Nothing matches.</p>
                )}
              </section>
            )}
          </div>
        )
      )}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
      {confirm && (
        <ConfirmDialog
          title={confirm.title}
          text={confirm.text}
          action={confirm.action}
          onClose={() => setConfirm(null)}
          onConfirm={() => {
            const go = confirm.run;
            setConfirm(null);
            void go();
          }}
        />
      )}
      {renaming && <RenameSheet file={renaming} onClose={() => setRenaming(null)} onDone={() => (setRenaming(null), setRelist((n) => n + 1))} />}
    </div>
  );
}

/**
 * A file's menu, on its app's start page and in the bar over it open (AppView.tsx): Rename, Delete. With share, also
 * Share… for a file in the appOS cloud: the start page's, since the bar has its own Share button.
 */
export function fileMenuItems(f: HomeFile, rename: () => void, remove: () => void, share = false): MenuItem[] {
  const only = deleteKind(f) === "remove";
  const liveWorker = share ? shareOf(f) : undefined;
  return [
    { label: "Rename…", run: rename },
    ...(liveWorker ? [{ label: "Share…", run: () => window.dispatchEvent(new CustomEvent(OPEN_SHARE, { detail: { appId: f.app.id, liveWorker, title: f.title } })) }] : []),
    { separator: true, label: only ? "Remove from this list" : "Delete…", danger: !only, run: remove },
  ];
}

/** Rename…: the file's name, editable; Enter saves. A refusal (taken, or not the owner) shows under the field. */
export function RenameSheet({ file, onClose, onDone }: { file: HomeFile; onClose: () => void; onDone: () => void }) {
  const sheet = useSheet(onClose);
  const [name, setName] = useState(file.title);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || name.trim() === file.title) return void sheet.ref.current?.close();
    setSaving(true);
    loadAllFiles()
      .then((all) => renameFile(file, name, all, file.title))
      .then(onDone, (err: unknown) => {
        setError(why(err));
        setSaving(false);
      });
  };
  return (
    <dialog {...sheet} className="app-info sheet" aria-labelledby="rename-title">
      <h2 id="rename-title">Rename {file.title}</h2>
      <form className="rename-form" onSubmit={save}>
        <input autoFocus aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} onFocus={(e) => e.currentTarget.select()} />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="app-info-actions">
          <button type="button" className="ghost" onClick={() => sheet.ref.current?.close()}>
            Cancel
          </button>
          <button disabled={saving || !name.trim()}>{saving ? "Renaming…" : "Rename"}</button>
        </div>
      </form>
    </dialog>
  );
}
