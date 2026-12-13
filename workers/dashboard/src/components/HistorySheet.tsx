// The History sheet: a cloud file's version history (Home's file menu, the Files app's History…). The cloud keeps
// every moment of a file's data for 30 days (workers/cloud/app-data.ts); this lists the moments appOS saved (before
// each update of the app, before each restore), takes any other by date and time, restores the file to it after a
// yes, then offers Undo. Its data alone goes back: who it's shared with, its links and its attachments stay, and
// whoever has it open reconnects. Only the owner restores. The cloud enforces all of it
// (workers/cloud/app-runner.ts #historyCall); this only shows it.
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { getApp } from "../lib/apps";
import { backendApp, shareCall } from "../lib/backend";
import { CloudError } from "../lib/cloud";
import { liveFilesOf, liveFileTitle } from "../lib/live-files";
import { parseLiveWorkerId } from "../lib/live-workers/model";
import { useSheet } from "./HomeSheets";

/** A moment appOS saved (workers/cloud/app-runner.ts HistoryPoint, without its bookmark). */
interface Point {
  id: string;
  at: number;
  kind: "update" | "restore";
  version?: string;
}
interface History {
  /** The oldest moment it can go back to. */
  from: number;
  points: Point[];
}
type View =
  | { kind: "loading" }
  | { kind: "ready"; history: History }
  /** Not a host or a file that keeps history. */
  | { kind: "unavailable"; text: string }
  | { kind: "denied" }
  | { kind: "error"; text: string };
/** What Restore asks a yes for: a saved moment or a picked one. */
type Ask = { at: number; body: { point: string } | { at: number } };
interface Restored {
  restored: { at: number };
  undo: Point;
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
/** "today at 5:40 PM", "yesterday at 9:02 AM", "Nov 26 at 5:40 PM". */
function when(t: number): string {
  const d = new Date(t);
  const now = new Date();
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  if (sameDay(d, now)) return `today at ${time}`;
  if (sameDay(d, new Date(now.getTime() - 864e5))) return `yesterday at ${time}`;
  return `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} at ${time}`;
}
const pointName = (p: Point) => (p.kind === "update" ? (p.version ? `Before the update to ${p.version}` : "Before an update") : "Before a restore");
/** A time as an <input type="datetime-local"> value, in this device's zone, to the minute. */
function local(t: number): string {
  const d = new Date(t - new Date(t).getTimezoneOffset() * 60_000);
  return d.toISOString().slice(0, 16);
}
const MINUTE = 60_000;

export function HistorySheet({ appId, liveWorker, title: given, onClose }: { appId: string; liveWorker: string; title?: string; onClose: () => void }) {
  const sheet = useSheet(onClose);
  const [title, setTitle] = useState(given ?? "");
  const [view, setView] = useState<View>({ kind: "loading" });
  const [picked, setPicked] = useState("");
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [undo, setUndo] = useState<Point | null>(null);
  const name = title || "this file";

  const load = useCallback(async () => {
    // Only the appOS cloud keeps history yet: a file elsewhere never asks its host.
    if (parseLiveWorkerId(liveWorker)?.host !== "cloud") return setView({ kind: "unavailable", text: "Only files in the appOS cloud keep version history yet." });
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      if (!given) setTitle(liveFileTitle((await liveFilesOf(appId)).find((g) => g.actor === liveWorker) ?? {}, app));
      const r = await shareCall<{ history: History }>(backendApp(app), liveWorker, "_history");
      setView({ kind: "ready", history: r.history });
    } catch (e) {
      const code = e instanceof CloudError ? e.code : "";
      if (code === "no-history") setView({ kind: "unavailable", text: "This file was made before appOS kept version history, so it has none. Files made from now on have it." });
      else if (code === "forbidden") setView({ kind: "denied" });
      else setView({ kind: "error", text: (e as Error).message });
    }
  }, [appId, liveWorker, given]);

  useEffect(() => {
    void load();
  }, [load]);

  /** Restores to what `body` names; `undoing`: the moment before the last restore, from Undo. */
  async function restore(body: Ask["body"], undoing: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNote(undoing ? "Undoing…" : "Restoring…");
    try {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      const r = await shareCall<Restored>(backendApp(app), liveWorker, "_history", "POST", body);
      setAsk(null);
      setPicked("");
      // Undo of an Undo is the restore again: offered once, then the saved moments have it.
      setUndo(undoing ? null : r.undo);
      setNote(undoing ? `Undone. ${name} is as it was before the restore.` : `Restored ${name} to ${when(r.restored.at)}.`);
      await load();
    } catch (e) {
      setNote("");
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function pick(e: FormEvent) {
    e.preventDefault();
    const at = new Date(picked).getTime();
    if (!picked || !Number.isFinite(at)) return;
    setError("");
    setNote("");
    setAsk({ at, body: { at } });
  }

  const history = view.kind === "ready" ? view.history : null;
  const now = Date.now();

  return (
    <dialog {...sheet} className="app-info sharing-sheet history-sheet" aria-labelledby="history-title">
      <h2 id="history-title">{title ? `History of ${title}` : "History"}</h2>
      {view.kind === "loading" && <p className="sharing-quiet">Loading…</p>}
      {view.kind === "unavailable" && <p className="sharing-quiet">{view.text}</p>}
      {view.kind === "denied" && <p className="sharing-quiet">Only the file's owner can restore it. Ask them if you need it as it was.</p>}
      {view.kind === "error" && (
        <div className="history-problem">
          <p className="sharing-quiet error" role="alert">
            Couldn't load its history: {view.text}
          </p>
          <button type="button" className="sharing-secondary" onClick={() => (setView({ kind: "loading" }), void load())}>
            Try again
          </button>
        </div>
      )}
      {history && ask && (
        <section className="sharing-section history-ask" aria-labelledby="history-ask-title">
          <h3 id="history-ask-title" className="history-ask-title">
            Restore {name} to {when(ask.at)}?
          </h3>
          <p className="sharing-quiet">
            It goes back for everyone on it, and whoever has it open reconnects. Who it's shared with and its attachments stay as they are. You can undo
            this.
          </p>
        </section>
      )}
      {history && !ask && (
        <>
          <p className="sharing-quiet">
            Go back to how {name} was at any moment since {when(history.from)}. It rewinds the whole file, for everyone on it.
          </p>
          <section className="sharing-section" aria-labelledby="history-points-title">
            <h3 id="history-points-title">Saved moments</h3>
            {history.points.length ? (
              <ul className="sharing-people history-points" aria-labelledby="history-points-title">
                {history.points.map((p) => (
                  <li key={p.id} data-point={p.id}>
                    <span className="sharing-who">
                      <span className="sharing-name">{pointName(p)}</span>
                      <small>{when(p.at)}</small>
                    </span>
                    <button
                      type="button"
                      className="sharing-secondary"
                      disabled={busy}
                      onClick={() => (setError(""), setNote(""), setAsk({ at: p.at, body: { point: p.id } }))}
                      aria-label={`Restore to ${pointName(p).toLowerCase()}, ${when(p.at)}`}
                    >
                      Restore…
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="sharing-quiet">None yet. appOS saves one before each update of the app and before each restore.</p>
            )}
          </section>
          <section className="sharing-section" aria-labelledby="history-pick-title">
            <h3 id="history-pick-title">Another moment</h3>
            <form className="history-pick" onSubmit={pick}>
              <div className="sharing-field">
                <input
                  type="datetime-local"
                  value={picked}
                  onChange={(e) => setPicked(e.target.value)}
                  min={local(Math.ceil(history.from / MINUTE) * MINUTE)}
                  max={local(Math.floor(now / MINUTE) * MINUTE)}
                  aria-labelledby="history-pick-title"
                  required
                />
              </div>
              <button type="submit" className="sharing-secondary" disabled={!picked || busy}>
                Restore…
              </button>
            </form>
          </section>
        </>
      )}
      <form method="dialog" className="sharing-foot">
        <p className="sharing-status" role="status">
          {error || !note ? null : note}
        </p>
        {error && (
          <p className="sharing-status error" role="alert">
            {error}
          </p>
        )}
        {ask ? (
          <>
            <button type="button" className="sharing-secondary" disabled={busy} onClick={() => (setAsk(null), setNote(""), setError(""))}>
              Cancel
            </button>
            <button type="button" disabled={busy} onClick={() => void restore(ask.body, false)} autoFocus>
              Restore
            </button>
          </>
        ) : (
          <>
            {undo && (
              <button type="button" className="sharing-secondary" disabled={busy} onClick={() => void restore({ point: undo.id }, true)}>
                Undo
              </button>
            )}
            <button>Done</button>
          </>
        )}
      </form>
    </dialog>
  );
}
