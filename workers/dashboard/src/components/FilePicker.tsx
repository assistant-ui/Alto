import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { composing } from "appos-ui/keys";
import { AppIcon } from "./AppIcon";
import type { InstalledApp } from "../lib/apps";
import type { CloudFolder } from "../lib/cloud";
import { isServerHost, type LiveWorkerEntry } from "../lib/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import { hostLabel } from "../lib/files";
import {
  answerPick,
  currentPick,
  lastPlace,
  newCloudFolder,
  newHosts,
  newOnHost,
  newableApps,
  onPicks,
  pickTitles,
  pickTree,
  pickable,
  rememberPlace,
  type PickRequest,
  type Place,
} from "../lib/picker";

/** The person's role in a file, in words; nothing for their own. */
const roleWords = (role: string) => (role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : "");
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const why = (e: unknown) => (e instanceof Error ? e.message : String(e));
const fileCount = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/** Line glyphs on a 24 grid. */
const GLYPHS = {
  folder: "M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9.5a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z",
  file: "M6.5 3h7.5l4.5 4.5v12a1.5 1.5 0 0 1-1.5 1.5h-10.5a1.5 1.5 0 0 1-1.5-1.5v-15a1.5 1.5 0 0 1 1.5-1.5zM13.5 3v5h5",
  cloud: "M7 18a5 5 0 0 1-.6-9.96A6 6 0 0 1 18 8.5a4.5 4.5 0 0 1-.5 9.5z",
  host: "M5 3h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM5 13h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zM7 7h.01M7 17h.01",
  chevron: "M9.5 6l6 6-6 6",
  info: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 11v5M12 8h.01",
};

const Glyph = ({ d, kind = "" }: { d: string; kind?: string }) => (
  <svg className={`picker-glyph ${kind}`} viewBox="0 0 24 24" aria-hidden>
    <path d={d} />
  </svg>
);

/** A name with its app's extension after it, dimmed: for show, never part of the name. */
const Named = ({ name, ext }: { name: string; ext?: string }) => (
  <span className="picker-row-name">
    {name}
    {ext && <span className="picker-ext">.{ext}</span>}
  </span>
);

type Row = { key: string; kind: "host"; host: string } | { key: string; kind: "folder"; folder: CloudFolder } | { key: string; kind: "file"; file: LiveWorkerEntry };

interface Tree {
  folders: CloudFolder[];
  named: Map<string, { title?: string; folder?: string }>;
  signedIn: boolean;
}

/**
 * The shell's Open and New dialogs (src/lib/picker.ts). One at a time. Both browse the same way, as a save sheet:
 * the hosts (when there are several), a host's folders under breadcrumbs, and this app's files there. Open picks a
 * file; New takes a name, a folder (or a new one) and Create. The app gets only what the user picked or made.
 */
export function FilePicker() {
  const [pick, setPick] = useState<PickRequest | undefined>(currentPick);
  useEffect(() => onPicks(() => setPick(currentPick())), []);
  return pick ? <PickerDialog key={pick.id} pick={pick} /> : null;
}

/** Where the dialog starts: the Files app's folder, else where this app's last file was made or picked here, else the default host's top. */
function startAt(pick: PickRequest, hosts: string[]): Place {
  if (pick.at && hosts.includes(pick.at.host)) return pick.at;
  return (pick.app && lastPlace(pick.app.bundleId)) || { host: hosts[0], folder: "" };
}

function PickerDialog({ pick }: { pick: PickRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pane = useRef<HTMLDivElement>(null);
  const crumbs = useRef<HTMLElement>(null);
  const nameField = useRef<HTMLInputElement>(null);
  const answered = useRef(false);
  const closing = useRef(false);
  const committing = useRef(false);
  /** After a move from the list: the row to focus next ("" the first). */
  const focusNext = useRef<string | null>(null);
  const hosts = useMemo(newHosts, []);
  const [mode, setMode] = useState(pick.mode);
  const [choices, setChoices] = useState<InstalledApp[] | null>(null);
  const [app, setApp] = useState<InstalledApp | undefined>(pick.app);
  const [files, setFiles] = useState<LiveWorkerEntry[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [tree, setTree] = useState<Tree | null>(null);
  const [chosen, setChosen] = useState<string[]>([]);
  /** null: the list of hosts. */
  const [place, setPlace] = useState<Place | null>(() => startAt(pick, hosts));
  const [name, setName] = useState(pick.app?.name ?? "");
  const [renamed, setRenamed] = useState(false);
  const [making, setMaking] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { multiple, kind } = pick;

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    let live = true;
    void pickTree().then((t) => live && setTree(t));
    // The Files app's New: the user picks the app too.
    if (!pick.app) void newableApps().then((l) => live && (setChoices(l), setApp((a) => a ?? l[0])));
    return () => {
      live = false;
    };
  }, [pick.app, pick.mode]);

  useEffect(() => {
    if (!app) return;
    let live = true;
    setFiles(null);
    void pickable(app, kind).then(
      (list) => {
        if (!live) return;
        setFiles(list);
        // Names as each file gives them, best effort; the list shows meanwhile.
        void pickTitles(app, list.map((f) => f.id), (id, title) => live && setTitles((t) => ({ ...t, [id]: title }))).catch(() => {});
      },
      () => live && setFiles([]),
    );
    return () => {
      live = false;
    };
  }, [app, kind]);

  // The Files app's New: the name follows the app picked until the user types one.
  useEffect(() => {
    if (app && !renamed) setName(app.name);
  }, [app, renamed]);

  const keepsFolders = (host: string) => host === CLOUD && !!tree?.signedIn;
  const folders = useMemo(() => tree?.folders ?? [], [tree]);
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);

  // A folder that's gone since (the last place, or deleted elsewhere): its host's top.
  useEffect(() => {
    if (tree && place?.folder && !known.has(place.folder)) setPlace({ host: place.host, folder: "" });
  }, [tree, known, place]);

  const path = useMemo(() => {
    const out: CloudFolder[] = [];
    for (let at = place?.folder, n = 0; at && n < 64; n++) {
      const f = folders.find((x) => x.id === at);
      if (!f) break;
      out.unshift(f);
      at = f.parent;
    }
    return out;
  }, [folders, place]);

  const titleOf = (id: string) => tree?.named.get(id)?.title ?? titles[id] ?? app?.name ?? "";
  const hostOf = (f: LiveWorkerEntry) => parseLiveWorkerId(f.id)?.host;
  const folderOf = (id: string) => {
    const at = tree?.named.get(id)?.folder;
    return at && known.has(at) ? at : "";
  };

  const rows: Row[] =
    place === null
      ? hosts.map((host) => ({ key: `host:${host}`, kind: "host", host }))
      : [
          ...(keepsFolders(place.host) ? folders.filter((f) => f.parent === place.folder).sort((a, b) => byName(a.name, b.name)) : []).map(
            (folder): Row => ({ key: `folder:${folder.id}`, kind: "folder", folder }),
          ),
          ...(files ?? [])
            .filter((f) => hostOf(f) === place.host && folderOf(f.id) === place.folder)
            .sort((a, b) => byName(titleOf(a.id), titleOf(b.id)))
            .map((file): Row => ({ key: `file:${file.id}`, kind: "file", file })),
        ];
  /** The rows the keyboard moves through: in New, this app's files are there to see, not to pick. */
  const nav = rows.filter((r) => r.kind !== "file" || mode === "open");
  const loading = tree === null || (mode === "open" && place !== null && files === null);

  const rowEls = () => [...(pane.current?.querySelectorAll<HTMLElement>("[data-row]") ?? [])];

  /** Goes to a place (null: the hosts); from the list, the focus follows to `focus` there, else its first row. */
  const go = (next: Place | null, focus = "") => {
    focusNext.current = pane.current?.contains(document.activeElement) ? focus : null;
    setMaking(false);
    setError(null);
    setActive(0);
    setPlace(next);
  };
  const up = () => {
    if (!place) return;
    if (place.folder) go({ host: place.host, folder: folders.find((f) => f.id === place.folder)?.parent ?? "" }, `folder:${place.folder}`);
    else if (hosts.length > 1) go(null, `host:${place.host}`);
  };

  useLayoutEffect(() => {
    const key = focusNext.current;
    if (key === null) return;
    focusNext.current = null;
    const els = rowEls();
    const i = Math.max(0, key ? els.findIndex((el) => el.dataset.row === key) : 0);
    setActive(i);
    (els[i] ?? pane.current)?.focus();
  }, [place]);

  // The breadcrumbs end at where the dialog is, however deep.
  useLayoutEffect(() => {
    if (crumbs.current) crumbs.current.scrollLeft = crumbs.current.scrollWidth;
  }, [place, path]);

  // New: the name, selected, as a save sheet starts. Else the dialog itself: the arrow keys go into the list.
  useEffect(() => {
    const field = nameField.current;
    if (mode === "new" && field && !field.disabled) (field.focus(), field.select());
    else ref.current?.focus();
  }, [mode]);

  const answer = (ids: string[] | null, named?: string, made = false) => {
    if (answered.current) return;
    answered.current = true;
    answerPick(pick.id, ids, app, named, made);
  };
  const remember = (at = place) => {
    if (app && at) rememberPlace(app.bundleId, { host: at.host, folder: keepsFolders(at.host) ? at.folder : "" });
  };
  const open = (ids: string[]) => {
    // Where a picked file is: here when one is, else the first one's place (the person may have browsed on after).
    const picked = (files ?? []).filter((f) => ids.includes(f.id));
    const here = picked.find((f) => place && hostOf(f) === place.host && folderOf(f.id) === place.folder);
    const first = picked[0] && hostOf(picked[0]);
    remember(here || !picked[0] || !first ? place : { host: first, folder: folderOf(picked[0].id) });
    // One file: its name as shown here, for its tab.
    answer(ids, ids.length === 1 ? titleOf(ids[0]) : undefined);
  };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  const keepsNames = place === null || place.host === CLOUD;
  const create = async (at = place) => {
    if (!app || !at || busy || committing.current) return;
    setBusy(true);
    setError(null);
    try {
      const folder = keepsFolders(at.host) ? at.folder : "";
      const named = name.trim() || app.name;
      const id = await newOnHost(app, at.host, kind, { name: named, ...(folder ? { folder } : {}) });
      remember(at);
      // The naming rule of where the file was made (Create on server makes it on the server while the device shows).
      answer([id], at.host === CLOUD ? named : undefined, true);
    } catch (e) {
      setError(why(e));
      setBusy(false);
    }
  };

  // appos.placement "server" and a device picked: a warning, and Create on server (the default) or Create here anyway.
  const servers = hosts.filter((h) => isServerHost(h) && (h !== CLOUD || !!tree?.signedIn));
  const warn = mode === "new" && app?.placement === "server" && place !== null && !isServerHost(place.host);
  // The cloud counts as a server once its listing says it's signed in. Until then no server is picked (Create on server
  // waits), or a quick click would make the file on another server.
  const pending = warn && tree === null && hosts.includes(CLOUD);
  const server = warn && !pending ? servers[0] : undefined;
  const device = place && /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(place.host) ? "this device" : hostLabel(place?.host ?? "");
  /** Create on server: the location switches to the server (where this app's last file there went, else its top), and the file is made there. */
  const createOnServer = () => {
    if (!app || !server || busy) return;
    const last = lastPlace(app.bundleId);
    const to = { host: server, folder: last?.host === server && keepsFolders(server) && known.has(last.folder) ? last.folder : "" };
    go(to);
    void create(to);
  };

  /** New folder's row: Enter or leaving it makes the folder and goes in; Esc or an empty name drops it. */
  const makeFolder = async (raw: string) => {
    if (!place || committing.current) return;
    const folderName = raw.replace(/\s+/g, " ").trim();
    if (!folderName) return setMaking(false);
    committing.current = true;
    setBusy(true);
    setError(null);
    try {
      const made = await newCloudFolder(folderName, place.folder);
      setTree((t) => t && { ...t, folders: [...t.folders, made] });
      setMaking(false);
      setActive(0);
      // Into it, unless the person went to another folder while it was made.
      setPlace((p) => (p && p.host === place.host && p.folder === place.folder ? { host: place.host, folder: made.id } : p));
      // Back to the name: Enter now makes the file in the new folder.
      nameField.current?.focus();
    } catch (e) {
      setError(why(e));
    } finally {
      committing.current = false;
      setBusy(false);
    }
  };

  const onListKey = (e: KeyboardEvent) => {
    const els = rowEls();
    // On a row, or on the pane itself (an empty folder): not in New folder's name.
    const i = els.indexOf(document.activeElement as HTMLElement);
    if (i < 0 && document.activeElement !== pane.current) return;
    const move = (to: number) => {
      e.preventDefault();
      const j = Math.max(0, Math.min(els.length - 1, to));
      if (!els[j]) return;
      setActive(j);
      els[j].focus();
      els[j].scrollIntoView({ block: "nearest" });
    };
    const row = nav[i];
    switch (e.key) {
      case "ArrowDown":
        return move(i + 1);
      case "ArrowUp":
        return move(i - 1);
      case "Home":
        return move(0);
      case "End":
        return move(els.length - 1);
      case "ArrowRight":
        if (row?.kind === "host") (e.preventDefault(), go({ host: row.host, folder: "" }));
        if (row?.kind === "folder") (e.preventDefault(), go({ host: place!.host, folder: row.folder.id }));
        return;
      case "ArrowLeft":
      case "Backspace":
        e.preventDefault();
        return up();
      case "Enter":
        // A checkbox row: Enter picks it too.
        if (row?.kind === "file" && multiple) (e.preventDefault(), toggle(row.file.id));
        return;
    }
  };

  const tabIndexOf = (r: Row) => (nav[Math.min(active, nav.length - 1)] === r ? 0 : -1);
  const renderRow = (r: Row): ReactNode => {
    if (r.kind === "host") {
      const n = files?.filter((f) => hostOf(f) === r.host).length;
      return (
        <button type="button" className="picker-row" data-row={r.key} tabIndex={tabIndexOf(r)} aria-label={`Host ${hostLabel(r.host)}`} onClick={() => go({ host: r.host, folder: "" })}>
          <Glyph d={r.host === CLOUD ? GLYPHS.cloud : GLYPHS.host} />
          <span className="picker-row-name">{hostLabel(r.host)}</span>
          {n !== undefined && <span className="picker-row-meta">{fileCount(n)}</span>}
          <Glyph d={GLYPHS.chevron} kind="chevron" />
        </button>
      );
    }
    if (r.kind === "folder") {
      return (
        <button
          type="button"
          className="picker-row"
          data-row={r.key}
          tabIndex={tabIndexOf(r)}
          aria-label={`Folder ${r.folder.name}`}
          onClick={() => go({ host: place!.host, folder: r.folder.id })}
        >
          <Glyph d={GLYPHS.folder} kind="folder" />
          <span className="picker-row-name">{r.folder.name}</span>
          <Glyph d={GLYPHS.chevron} kind="chevron" />
        </button>
      );
    }
    const f = r.file;
    const title = titleOf(f.id);
    const label = `${title} on ${hostLabel(place!.host)}`;
    const role = roleWords(f.role);
    if (mode === "new") {
      return (
        <div className="picker-row dim" aria-disabled="true">
          <Glyph d={GLYPHS.file} />
          <Named name={title} ext={app?.extension} />
        </div>
      );
    }
    if (multiple) {
      return (
        <label className="picker-row">
          <input type="checkbox" data-row={r.key} tabIndex={tabIndexOf(r)} checked={chosen.includes(f.id)} onChange={() => toggle(f.id)} aria-label={label} />
          <Named name={title} ext={app?.extension} />
          {role && <span className="picker-row-meta">{role}</span>}
        </label>
      );
    }
    return (
      <button type="button" className="picker-row" data-row={r.key} tabIndex={tabIndexOf(r)} aria-label={label} onClick={() => open([f.id])}>
        <Glyph d={GLYPHS.file} />
        <Named name={title} ext={app?.extension} />
        {role && <span className="picker-row-meta">{role}</span>}
      </button>
    );
  };

  const appName = app?.name ?? "";
  const empty =
    place === null ? "" : keepsFolders(place.host) ? `No folders or ${appName} files here.` : `No ${appName} files on ${hostLabel(place.host)} yet.`;
  const heading = mode === "open" ? `Open in ${appName}` : app && pick.app ? `New ${app.name} file` : "New file";
  const trail: { key: string; label: string; to: Place | null; here: boolean }[] = [
    ...(hosts.length > 1 ? [{ key: "hosts", label: "Hosts", to: null, here: place === null }] : []),
    ...(place ? [{ key: "host", label: hostLabel(place.host), to: { host: place.host, folder: "" }, here: !place.folder }] : []),
    ...(place ? path.map((f) => ({ key: f.id, label: f.name, to: { host: place.host, folder: f.id }, here: f.id === place.folder })) : []),
  ];

  return (
    <dialog
      ref={ref}
      className="app-info file-picker"
      aria-labelledby="picker-title"
      tabIndex={-1}
      onClose={() => answer(null)}
      onCancel={(e) => {
        // Esc in New folder's row drops the row, not the dialog.
        if (making) (e.preventDefault(), setMaking(false));
      }}
      onKeyDown={(e) => {
        if (e.target !== ref.current || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
        e.preventDefault();
        (rowEls()[0] ?? pane.current)?.focus();
      }}
    >
      <header className="picker-head">
        {app ? <AppIcon name={app.name} icon={app.icon} appKey={app.key} /> : null}
        <h2 id="picker-title">{heading}</h2>
      </header>

      {mode === "new" && (
        <form
          className="picker-fields"
          onSubmit={(e) => {
            e.preventDefault();
            if (pending) return;
            if (server) createOnServer();
            else void create();
          }}
        >
          {!pick.app && (
            <>
              <span className="picker-label for-apps" id="picker-app-label">
                App
              </span>
              <div className="picker-apps" role="radiogroup" aria-labelledby="picker-app-label">
                {(choices ?? []).map((a) => (
                  <button key={a.id} type="button" role="radio" aria-checked={a.id === app?.id} className="picker-app" onClick={() => setApp(a)}>
                    <AppIcon name={a.name} icon={a.icon} appKey={a.key} />
                    {a.name}
                  </button>
                ))}
              </div>
            </>
          )}
          <label className="picker-label" htmlFor="picker-name">
            Name
          </label>
          <div className="picker-name">
            <input
              id="picker-name"
              ref={nameField}
              value={keepsNames ? name : appName}
              disabled={!keepsNames}
              maxLength={120}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => (setName(e.target.value), setRenamed(true))}
            />
            {app?.extension && (
              <span className="picker-name-ext" aria-hidden>
                <span>{keepsNames ? name : appName}</span>.{app.extension}
              </span>
            )}
          </div>
          {!keepsNames && place && <p className="picker-note">{hostLabel(place.host)} names new files after their app for now.</p>}
        </form>
      )}

      <section className="picker-browser" aria-label="Where">
        <nav className="picker-crumbs" ref={crumbs} aria-label="Location">
          {trail.map((c, i) => (
            <Fragment key={c.key}>
              {i > 0 && (
                <span className="picker-sep" aria-hidden>
                  ›
                </span>
              )}
              {c.here ? (
                <span className="picker-crumb" aria-current="location">
                  {c.label}
                </span>
              ) : (
                <button type="button" className="ghost picker-crumb" onClick={() => go(c.to)}>
                  {c.label}
                </button>
              )}
            </Fragment>
          ))}
        </nav>
        <div className="picker-pane" ref={pane} tabIndex={-1} onKeyDown={onListKey}>
          {!loading && (
            <ul className="picker-list" aria-label={mode === "open" ? `${appName} files` : "Folders"}>
              {making && (
                <li>
                  <div className="picker-row making">
                    <Glyph d={GLYPHS.folder} kind="folder" />
                    <input
                      className="picker-folder-name"
                      aria-label="New folder name"
                      defaultValue="untitled folder"
                      maxLength={120}
                      autoComplete="off"
                      spellCheck={false}
                      autoFocus
                      onFocus={(e) => e.currentTarget.select()}
                      onKeyDown={(e) => {
                        // Enter and Esc while an input method composes are its own.
                        if (composing(e)) return;
                        if (e.key === "Enter") (e.preventDefault(), void makeFolder(e.currentTarget.value));
                        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), (e.currentTarget.dataset.dropped = "1"), setMaking(false));
                      }}
                      // Leaving it makes the folder, unless Esc dropped it or Cancel is closing the dialog.
                      onBlur={(e) => !closing.current && !e.currentTarget.dataset.dropped && void makeFolder(e.currentTarget.value)}
                    />
                  </div>
                </li>
              )}
              {rows.map((r) => (
                <li key={r.key}>{renderRow(r)}</li>
              ))}
            </ul>
          )}
          {!loading && !rows.length && !making && <p className="picker-empty">{empty}</p>}
        </div>
      </section>

      {warn && (
        <div className="picker-warning" role="note">
          <Glyph d={GLYPHS.info} />
          <div>
            <p>
              {appName} works best on a server. Agents can only reach it while <span className="picker-nowrap">{device}</span> is awake, and services like ChatGPT can't reach it at all.
            </p>
            {server && (
              <button type="button" className="ghost" disabled={busy} onClick={() => void create()}>
                Create here anyway
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="picker-error" role="alert">
          {error}
        </p>
      )}

      <footer className="picker-foot">
        {mode === "open" ? (
          <button type="button" className="ghost" onClick={() => setMode("new")}>
            New…
          </button>
        ) : (
          place &&
          keepsFolders(place.host) && (
            <button type="button" className="ghost" disabled={making || busy} onClick={() => setMaking(true)}>
              New folder
            </button>
          )
        )}
        <div className="picker-foot-end">
          <button
            type="button"
            className="ghost"
            // Cancel while New folder's row is open drops the row: no folder.
            onPointerDown={() => (closing.current = true)}
            onPointerLeave={() => (closing.current = false)}
            onClick={() => ref.current?.close()}
          >
            Cancel
          </button>
          {mode === "new" ? (
            <button type="button" disabled={busy || !app || !place || pending} onClick={() => (server ? createOnServer() : void create())}>
              {busy && !making ? "Creating…" : server || pending ? "Create on server" : "Create"}
            </button>
          ) : (
            multiple && (
              <button type="button" disabled={chosen.length === 0} onClick={() => open(chosen)}>
                {chosen.length > 1 ? `Open ${chosen.length} files` : "Open"}
              </button>
            )
          )}
        </div>
      </footer>
    </dialog>
  );
}
