import { useEffect, useMemo, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import type { InstalledApp } from "../lib/apps";
import type { CloudFolder } from "../lib/cloud";
import type { LiveWorkerEntry } from "../lib/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../lib/live-workers/model";
import { hostLabel } from "../lib/files";
import { answerPick, currentPick, newHosts, newOnHost, newableApps, onPicks, pickTitles, pickTree, pickable, type PickRequest } from "../lib/picker";

/** The person's role in a file, in words; nothing for their own. */
const roleWords = (role: string) => (role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : "");
const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

/**
 * The shell's Open and New dialogs (src/lib/picker.ts). One at a time. Open browses a host's folders and the app's
 * files there; New takes a host, a folder and a name. The app gets only what the user picked or made.
 */
export function FilePicker() {
  const [pick, setPick] = useState<PickRequest | undefined>(currentPick);
  useEffect(() => onPicks(() => setPick(currentPick())), []);
  return pick ? <PickerDialog key={pick.id} pick={pick} /> : null;
}

function PickerDialog({ pick }: { pick: PickRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  const [mode, setMode] = useState(pick.mode);
  const [choices, setChoices] = useState<InstalledApp[] | null>(null);
  const [app, setApp] = useState<InstalledApp | undefined>(pick.app);
  const [files, setFiles] = useState<LiveWorkerEntry[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [tree, setTree] = useState<{ folders: CloudFolder[]; named: Map<string, { title?: string; folder?: string }> }>({ folders: [], named: new Map() });
  const [chosen, setChosen] = useState<string[]>([]);
  const hosts = newHosts();
  const [host, setHost] = useState(pick.at && hosts.includes(pick.at.host) ? pick.at.host : hosts[0]);
  const [folder, setFolder] = useState(pick.at?.folder ?? "");
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { multiple, kind } = pick;

  useEffect(() => {
    ref.current?.showModal();
    let live = true;
    void pickTree().then((t) => live && setTree(t));
    // The Files app's New: the user picks the app too.
    if (!pick.app) void newableApps().then((l) => live && (setChoices(l), setApp((a) => a ?? l[0])));
    return () => {
      live = false;
    };
  }, [pick.app]);

  useEffect(() => {
    if (!app || mode !== "open") return;
    let live = true;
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
  }, [app, kind, mode]);

  useEffect(() => {
    if (mode === "new" && app) setName((n) => n || app.name);
  }, [mode, app]);

  const answer = (ids: string[] | null) => {
    if (answered.current) return;
    answered.current = true;
    answerPick(pick.id, ids, app);
  };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const folders = host === CLOUD ? tree.folders : [];
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders]);
  const path = useMemo(() => {
    const out: CloudFolder[] = [];
    for (let at = folder, n = 0; at && n < 64; n++) {
      const f = folders.find((x) => x.id === at);
      if (!f) break;
      out.unshift(f);
      at = f.parent;
    }
    return out;
  }, [folders, folder]);
  const titleOf = (id: string) => tree.named.get(id)?.title ?? titles[id] ?? app?.name ?? "";
  const here = (files ?? [])
    .filter((f) => parseLiveWorkerId(f.id)?.host === host)
    .filter((f) => {
      const at = tree.named.get(f.id)?.folder;
      return (at && known.has(at) ? at : "") === folder;
    })
    .sort((a, b) => byName(titleOf(a.id), titleOf(b.id)));
  const sub = folders.filter((f) => f.parent === folder).sort((a, b) => byName(a.name, b.name));
  const go = (h: string, f = "") => {
    setHost(h);
    setFolder(f);
  };

  const create = async () => {
    if (!app) return;
    setBusy(true);
    setError(null);
    try {
      answer([await newOnHost(app, host, kind, { name: name.trim() || app.name, ...(host === CLOUD && folder ? { folder } : {}) })]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  const heading = mode === "open" ? `Open in ${app?.name ?? ""}` : app && pick.app ? `New ${app.name} file` : "New file";
  return (
    <dialog ref={ref} className="app-info sheet launcher file-picker" aria-labelledby="picker-title" onClose={() => answer(null)}>
      <div className="app-info-head">
        {app ? <AppIcon name={app.name} icon={app.icon} appKey={app.key} /> : null}
        <div>
          <h2 id="picker-title">{heading}</h2>
          <p className="app-publisher">
            {mode === "new" ? "Pick where it goes and what it's called." : multiple ? "Pick one or more files, or make a new one." : "Pick a file, or make a new one."}
          </p>
        </div>
      </div>
      <div className="picker-where">
        <label className="picker-host">
          {mode === "new" ? "On" : "Host"}
          <select aria-label="Host" value={host} onChange={(e) => go(e.target.value)}>
            {hosts.map((h) => (
              <option key={h} value={h}>
                {hostLabel(h)}
              </option>
            ))}
          </select>
        </label>
        {host === CLOUD && (
          <nav className="picker-path" aria-label="Folder">
            <button type="button" className="ghost" aria-current={folder ? undefined : "location"} onClick={() => go(host)}>
              {hostLabel(host)}
            </button>
            {path.map((f) => (
              <span key={f.id}>
                {" › "}
                <button type="button" className="ghost" aria-current={f.id === folder ? "location" : undefined} onClick={() => go(host, f.id)}>
                  {f.name}
                </button>
              </span>
            ))}
          </nav>
        )}
      </div>
      {mode === "open" && files === null ? (
        <p className="sheet-empty" role="status">
          Loading…
        </p>
      ) : mode === "new" && !sub.length ? null : (
        <ul className="file-list" aria-label={mode === "open" ? `${app?.name} files` : "Folders"}>
          {sub.map((f) => (
            <li key={f.id}>
              <button className="file-open picker-folder" aria-label={`Folder ${f.name}`} onClick={() => go(host, f.id)}>
                <span className="file-title">{f.name}</span>
                <span className="file-meta">Folder</span>
              </button>
            </li>
          ))}
          {mode === "open" &&
            here.map((f) => {
              const where = hostLabel(host);
              const title = titleOf(f.id);
              const meta = [where, roleWords(f.role)].filter(Boolean).join(" · ");
              return (
                <li key={f.id}>
                  {multiple ? (
                    <label className="file-open">
                      <input type="checkbox" checked={chosen.includes(f.id)} onChange={() => toggle(f.id)} aria-label={`${title} on ${where}`} />
                      <span className="file-title">{title}</span>
                      <span className="file-meta">{meta}</span>
                    </label>
                  ) : (
                    <button className="file-open" aria-label={`${title} on ${where}`} onClick={() => answer([f.id])}>
                      <span className="file-title">{title}</span>
                      <span className="file-meta">{meta}</span>
                    </button>
                  )}
                </li>
              );
            })}
          {mode === "open" && !sub.length && !here.length && <li className="sheet-empty">No {app?.name} files here.</li>}
        </ul>
      )}
      {mode === "new" && (
        <form
          className="picker-new-file"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          {!pick.app && (
            <label>
              App
              <select aria-label="App" value={app?.id ?? ""} onChange={(e) => setApp(choices?.find((a) => a.id === e.target.value))}>
                {(choices ?? []).map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Name
            <input aria-label="Name" value={name} maxLength={120} autoComplete="off" spellCheck={false} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          {host !== CLOUD && <p className="sheet-text">{hostLabel(host)} keeps no names or folders yet: it is named after its app there.</p>}
        </form>
      )}
      {error && (
        <p className="error sheet-error" role="alert">
          {error}
        </p>
      )}
      <div className="app-info-actions picker-actions">
        <button type="button" className="ghost" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        {mode === "open" ? (
          <>
            <button type="button" className="ghost" onClick={() => setMode("new")}>
              New…
            </button>
            {multiple && (
              <button type="button" disabled={chosen.length === 0} onClick={() => answer(chosen)}>
                Open {chosen.length > 1 ? `${chosen.length} files` : ""}
              </button>
            )}
          </>
        ) : (
          <button type="button" disabled={busy || !app} onClick={() => void create()}>
            Create
          </button>
        )}
      </div>
    </dialog>
  );
}
