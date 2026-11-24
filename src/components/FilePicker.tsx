import { useEffect, useRef, useState } from "react";
import { AppIcon } from "./AppIcon";
import type { LiveWorkerEntry } from "../lib/live-workers/hosts";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { hostLabel } from "../lib/files";
import { answerPick, currentPick, newHosts, newOnHost, onPicks, pickTitles, pickable, type PickRequest } from "../lib/picker";

/** The person's role in a file, in words; nothing for their own. */
const roleWords = (role: string) => (role === "editor" ? "Can edit" : role === "viewer" ? "Can view" : "");

/** The shell's Open sheet for an app's appos.files.open() (src/lib/picker.ts). One at a time. */
export function FilePicker() {
  const [pick, setPick] = useState<PickRequest | undefined>(currentPick);
  useEffect(() => onPicks(() => setPick(currentPick())), []);
  return pick ? <PickerDialog key={pick.id} pick={pick} /> : null;
}

function PickerDialog({ pick }: { pick: PickRequest }) {
  const ref = useRef<HTMLDialogElement>(null);
  const answered = useRef(false);
  const [files, setFiles] = useState<LiveWorkerEntry[] | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [chosen, setChosen] = useState<string[]>([]);
  const hosts = newHosts();
  const [host, setHost] = useState(hosts[0]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { app, multiple, kind } = pick;

  useEffect(() => {
    ref.current?.showModal();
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
  }, [app, kind]);

  const answer = (ids: string[] | null) => {
    if (answered.current) return;
    answered.current = true;
    answerPick(pick.id, ids);
  };
  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const makeNew = async () => {
    setBusy(true);
    setError(null);
    try {
      answer([await newOnHost(app, host, kind)]);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <dialog ref={ref} className="app-info sheet launcher file-picker" aria-labelledby="picker-title" onClose={() => answer(null)}>
      <div className="app-info-head">
        <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
        <div>
          <h2 id="picker-title">Open in {app.name}</h2>
          <p className="app-publisher">{multiple ? "Pick one or more files, or make a new one." : "Pick a file, or make a new one."}</p>
        </div>
      </div>
      {files === null ? (
        <p className="sheet-empty" role="status">
          Loading…
        </p>
      ) : files.length === 0 ? (
        <p className="sheet-empty">No files yet.</p>
      ) : (
        <ul className="file-list" aria-label={`${app.name} files`}>
          {files.map((f) => {
            const where = hostLabel(parseLiveWorkerId(f.id)?.host ?? "");
            const title = titles[f.id] ?? app.name;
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
        </ul>
      )}
      {error && (
        <p className="error sheet-error" role="alert">
          {error}
        </p>
      )}
      <div className="app-info-actions picker-actions">
        <label className="picker-host">
          New on
          <select aria-label="Host" value={host} onChange={(e) => setHost(e.target.value)}>
            {hosts.map((h) => (
              <option key={h} value={h}>
                {hostLabel(h)}
              </option>
            ))}
          </select>
        </label>
        <button type="button" className="ghost" disabled={busy} onClick={() => void makeNew()}>
          New
        </button>
        <button type="button" className="ghost" onClick={() => ref.current?.close()}>
          Cancel
        </button>
        {multiple && (
          <button type="button" disabled={chosen.length === 0} onClick={() => answer(chosen)}>
            Open {chosen.length > 1 ? `${chosen.length} files` : ""}
          </button>
        )}
      </div>
    </dialog>
  );
}
