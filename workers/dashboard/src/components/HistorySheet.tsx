// The History sheet: a file's copies from before each update of its app and each restore, newest first (the Files
// app's History…). Its owner puts one back after a yes, for everyone on the file, and may undo that at once; the file's
// host makes the copies and enforces all of it (the cloud: workers/cloud/history.ts), this only shows it.
import { useCallback, useEffect, useState } from "react";
import { getApp } from "../lib/apps";
import { backendApp, shareCall } from "../lib/backend";
import { FILE_RESTORED } from "../lib/sandbox";
import { releaseLabel, type Release } from "../lib/swbn/release";
import { ghostButton } from "./Button";
import { Dialog, dialogActions } from "./Dialog";
import { ConfirmDialog } from "./HomeSheets";
import { sharingName, sharingPeople, sharingQuiet, sharingSecondary, sharingStatus, sharingWho } from "./looks";
import { Skeleton, SkeletonWait } from "./SkeletonReveal";

/** A copy as its host shows it (workers/cloud/history.ts shownCopy). */
interface Copy {
  id: string;
  at: number;
  why: "update" | "restore";
  to?: Release;
}

/** "today at 5:40 PM", "yesterday at 9:02 AM", "Nov 26 at 5:40 PM". */
function when(t: number): string {
  const d = new Date(t);
  const time = d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = d.toDateString() === new Date().toDateString() ? "today" : d.toDateString() === yesterday.toDateString() ? "yesterday" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${day} at ${time}`;
}
const nameOf = (c: Copy) => (c.why === "restore" ? "Before a restore" : c.to ? `Before the update to ${releaseLabel(c.to)}` : "Before an update");

export function HistorySheet({ appId, liveWorker, title, onClose }: { appId: string; liveWorker: string; title: string; onClose: () => void }) {
  const [copies, setCopies] = useState<Copy[] | null>(null);
  const [asking, setAsking] = useState<Copy | null>(null);
  const [undo, setUndo] = useState<Copy | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");

  const call = useCallback(
    async <T,>(method?: "POST", body?: unknown) => {
      const app = await getApp(appId);
      if (!app) throw new Error("That app is gone.");
      return shareCall<T>(backendApp(app), liveWorker, "_history", method, body);
    },
    [appId, liveWorker],
  );
  const load = useCallback(() => call<{ copies: Copy[] }>().then((r) => setCopies(r.copies)), [call]);
  useEffect(() => {
    load().catch((e: Error) => setError(e.message));
  }, [load]);

  /** Puts `copy` back; `undoing`: it is the file as it was before the last restore. */
  async function restore(copy: Copy, undoing = false) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const done = await call<{ undo: Copy }>("POST", { restore: copy.id });
      window.dispatchEvent(new CustomEvent(FILE_RESTORED, { detail: liveWorker }));
      setUndo(undoing ? null : done.undo);
      setNote(undoing ? "Undone. The file is as it was before the restore." : `Restored to how it was ${when(copy.at)}.`);
      // It is restored whether the list can be read again or not.
      await load().catch(() => {});
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setAsking(null);
    }
  }

  return (
    <>
      <Dialog dismissOnBackdrop onClose={onClose} className="history-sheet [--dialog-width:460px] open:flex open:flex-col open:gap-4.5 [&_h2]:min-w-0 [&_h2]:wrap-anywhere" heading={`History of ${title}`}>
        {!copies && !error && (
          <SkeletonWait label="Loading its history" className="[&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-5">
            {[176, 148].map((w) => (
              <span key={w} className="flex flex-col gap-2">
                <Skeleton width={w} />
                <Skeleton width={w - 56} />
              </span>
            ))}
          </SkeletonWait>
        )}
        {copies && (
          <p className={sharingQuiet}>
            {copies.length ? "Alto copies this file before each update of its app and before each restore. A copy is kept for up to 30 days." : "No copies yet. Alto makes one before each update of this file's app."}
          </p>
        )}
        {copies && copies.length > 0 && (
          <ul className={sharingPeople} aria-label="Copies">
            {copies.map((c) => (
              <li key={c.id} data-copy={c.id}>
                <span className={sharingWho}>
                  <span className={sharingName}>{nameOf(c)}</span>
                  <small className="first-letter:uppercase">{when(c.at)}</small>
                </span>
                <button type="button" className={sharingSecondary} aria-haspopup="dialog" disabled={busy} onClick={() => setAsking(c)} aria-label={`Restore the copy from ${when(c.at)}`}>
                  Restore…
                </button>
              </li>
            ))}
          </ul>
        )}
        <form method="dialog" className={`${dialogActions} sharing-foot [&.sharing-foot]:m-0`}>
          <p className={`${sharingStatus} [&.error]:text-danger ${error ? "error" : ""}`} role={error ? "alert" : "status"}>
            {error || note}
          </p>
          {undo && (
            <button type="button" className={ghostButton} disabled={busy} onClick={() => void restore(undo, true)}>
              Undo
            </button>
          )}
          <button>Done</button>
        </form>
      </Dialog>
      {/* Beside the sheet, not in it: React passes a dialog's close up to an outer dialog's onClose. */}
      {asking && (
        <ConfirmDialog
          title={`Restore ${title}?`}
          text={`Everyone on it gets the file as it was ${when(asking.at)}. The app keeps its current version, and attachments and sharing stay as they are. You can undo this.`}
          action="Restore"
          busy="Restoring…"
          harmless
          onClose={() => setAsking(null)}
          onConfirm={() => restore(asking)}
        />
      )}
    </>
  );
}
