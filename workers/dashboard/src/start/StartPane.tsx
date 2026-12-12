import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Link, useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { ago } from "../components/HomeSheets";
import { getApp, onAppsChanged, publisherLabel, type InstalledApp } from "../lib/apps";
import { loadOwnFiles, startLists, type Own } from "../lib/app-files";
import { useAccount } from "../lib/cloud";
import { DEVICE, hostLabel, liveFileForLiveWorker, newFromDialog, openHomeFile } from "../lib/files";
import { onLiveFilesChanged } from "../lib/live-files";
import { onHostsChanged } from "../lib/live-workers/saved-hosts";
import { canMakeOnHosts, classesOf, lastPlace, newHosts, pickFiles } from "../lib/picker";
import { markOpenStart } from "../lib/sandbox";
import { appManifest } from "../lib/hosted";
import { closeTab, replaceTab, setTabInfo } from "../lib/tabs";
import { renameScreen } from "../lib/windows";
import { moveWindow } from "../canvas/store";
import { activeAppId } from "../pages/AppView";
import { startAppId } from "../terminal/bridge";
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
 * A file-based app's start page (01-spec/01-app-files.md, "Apps and files"): what the app opens on from Home, Apps or
 * the canvas launcher when none of its files is open. The shell draws it, so apps need nothing: the app, New file and
 * Open… (the shell's dialogs), the files opened on this device, and every file of the app on every host and here,
 * its home file first. Picking or making one turns this tab into the file, in its place.
 */
export function StartPane({ id, active, windowed, side }: { id: string; active: boolean; windowed?: boolean; side?: boolean }) {
  const appId = startAppId(id);
  const [app, setApp] = useState<InstalledApp | null | undefined>(undefined);
  const [own, setOwn] = useState<Own[] | undefined>(undefined);
  const [listError, setListError] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [where, setWhere] = useState<string | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const [relist, setRelist] = useState(0);
  const account = useAccount().status;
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
      origin: location.origin,
      publisher: publisherLabel(app).text,
      title: `${app.name}\nPick a file, or make one`,
    });
  }, [id, app]);

  // The app's files, again when files here, the hosts or the sign-in change.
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
  }, [app, account, relist]);

  const description = useMemo(() => (app ? appManifest(app).description : undefined), [app]);
  const { recent, all } = useMemo(() => startLists(own ?? []), [own]);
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

  /** This tab becomes the file, where it is: its tab, its canvas window, the side window, the URL. */
  const become = (file: string) => {
    markOpenStart();
    moveWindow(id, file);
    renameScreen(id, file);
    replaceTab(id, file);
    if (activeAppId(window.location.pathname) === id) navigate(`/apps/${file}`, { replace: true });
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

  const row = (o: Own, meta: (string | false | undefined)[], when?: number) => (
    <li key={o.entry.address}>
      <button type="button" className="start-row" data-home={o.file.home ? "" : undefined} disabled={busy} onClick={() => run(() => openHomeFile(o.file))}>
        <span className="start-row-text">
          <span className="start-row-name">{o.entry.name}</span>
          <span className="start-row-meta">{meta.filter(Boolean).join(" · ")}</span>
        </span>
        {o.file.home && <span className="start-home">Home</span>}
        {when !== undefined && <span className="start-row-when">{ago(when)}</span>}
      </button>
    </li>
  );

  return (
    <div ref={pane} className={`app-pane start-pane${active ? " active" : ""}${windowed ? " windowed" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active && !windowed} onKeyDown={onKeyDown}>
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
            </header>
            <div className="start-actions">
              <button type="button" disabled={busy} onClick={() => newOne(app)}>
                New file
              </button>
              {!!own?.length && !app.remote && classesOf(app).length > 0 && (
                <button type="button" className="start-secondary" disabled={busy} onClick={() => openOne(app)}>
                  Open…
                </button>
              )}
            </div>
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
              <p className="start-empty">No files yet. A new one is stored {where === DEVICE ? "on this device" : `in ${hostLabel(where ?? DEVICE)}`}.</p>
            ) : (
              <>
                {recent.length > 0 && (
                  <section className="start-section" aria-labelledby={`${id}-recent`}>
                    <h2 id={`${id}-recent`}>Recent</h2>
                    <ul className="start-rows" aria-label="Recent">
                      {recent.map((o) => row(o, [o.entry.host, o.entry.shared && "Shared"], o.entry.openedAt))}
                    </ul>
                  </section>
                )}
                <section className="start-section" aria-labelledby={`${id}-all`}>
                  <div className="start-section-head">
                    <h2 id={`${id}-all`}>All files</h2>
                    {all.length > FILTER_FROM && <input type="search" className="start-filter" placeholder="Filter…" aria-label="Filter files" value={filter} onChange={(e) => setFilter(e.target.value)} />}
                  </div>
                  {shown.length ? (
                    <ul className="start-rows" aria-label="All files">
                      {shown.map((o) => row(o, [o.entry.host, o.entry.folder, o.entry.shared && "Shared"]))}
                    </ul>
                  ) : (
                    <p className="start-empty">Nothing matches.</p>
                  )}
                </section>
              </>
            )}
          </div>
        )
      )}
    </div>
  );
}
