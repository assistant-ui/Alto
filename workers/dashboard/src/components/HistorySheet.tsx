// The History sheet: the file as it is now, then its copies from before each update of its app and each restore, newest
// first (the Files app's Version history…). Its owner puts one back after a yes, for everyone on the file, and may undo that at once; the file's
// host makes the copies and enforces all of it (the cloud: workers/cloud/history.ts), this only shows it.
import { useCallback, useEffect, useState } from "react";
import { getApp, type InstalledApp } from "../lib/apps";
import { backendApp, shareCall } from "../lib/backend";
import { FILE_RESTORED } from "../lib/sandbox";
import { releaseLabel, type Release } from "../lib/swbn/release";
import { AppIcon } from "./AppIcon";
import { Button } from "./Button";
import { Dialog, dialogActions } from "./Dialog";
import { ConfirmDialog } from "./HomeSheets";
import { Skeleton, SkeletonWait } from "./SkeletonReveal";

/** A copy as its host shows it (workers/cloud/history.ts shownCopy). */
interface Copy {
  id: string;
  at: number;
  why: "update" | "restore";
  to?: Release;
}

/** For a few minutes after a deploy, a runner from before it hands these calls to the app itself, which may answer anything. */
const isCopy = (c: unknown): c is Copy => typeof (c as Copy | null)?.id === "string" && typeof (c as Copy).at === "number";
const notReady = () => new Error("Alto can't show this file's versions yet. Try again in a few minutes.");

/** "today", "yesterday" or "Nov 26", then "5:40 PM". */
function dayAndTime(t: number): [day: string, time: string] {
  const d = new Date(t);
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const day = d.toDateString() === new Date().toDateString() ? "today" : d.toDateString() === yesterday.toDateString() ? "yesterday" : d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return [day, d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })];
}
const when = (c: Copy) => dayAndTime(c.at).join(" at ");

/** Why the copy was made. The build is named beside its version only where another copy's build has that version too. */
function reason(c: Copy, copies: Copy[]): string {
  if (c.why === "restore") return "Before a restore";
  if (!c.to) return "Before an app update";
  const alone = c.to.version && !copies.some((o) => o.to && o.to.version === c.to!.version && o.to.build !== c.to!.build);
  return `Before the update to ${alone ? c.to.version : releaseLabel(c.to)}`;
}

/** The versions, a line through them: each has a dot on it, the file as it is now a filled one. */
const versions = "list-none m-0 p-0 max-h-[min(312px,44dvh)] overflow-y-auto [overscroll-behavior:contain]";
const version =
  "relative flex items-center gap-3 min-h-13 pl-6 before:content-[''] before:absolute before:left-1 before:inset-y-0 before:w-px before:bg-border first:before:top-1/2 last:before:bottom-1/2 only:before:hidden after:content-[''] after:absolute after:left-0 after:top-1/2 after:-translate-y-1/2 after:size-2.25 after:rounded-full after:border-[1.5px] after:border-ink-subtle after:bg-background aria-current:after:border-badge aria-current:after:bg-badge";
const versionText = "flex-1 min-w-0 flex flex-col leading-[1.4] [&_span]:first-letter:uppercase [&_small]:text-caption [&_small]:text-muted-foreground [&_small]:wrap-anywhere";

export function HistorySheet({ appId, liveWorker, title, onClose }: { appId: string; liveWorker: string; title: string; onClose: () => void }) {
  const [app, setApp] = useState<InstalledApp>();
  const [copies, setCopies] = useState<Copy[] | null>(null);
  const [asking, setAsking] = useState<Copy | null>(null);
  const [undo, setUndo] = useState<Copy | null>(null);
  const [busy, setBusy] = useState(false);
  /** What the last restore did to the file as it is now. */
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
  const load = useCallback(async () => {
    const copies = (await call<{ copies?: unknown } | null>())?.copies;
    if (!Array.isArray(copies) || !copies.every(isCopy)) throw notReady();
    setCopies(copies);
  }, [call]);
  useEffect(() => {
    void getApp(appId).then(setApp, () => {});
    load().catch((e: Error) => setError(e.message));
  }, [appId, load]);

  /** Puts `copy` back; `undoing`: it is the file as it was before the last restore. */
  async function restore(copy: Copy, undoing = false) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const undo = (await call<{ undo?: unknown } | null>("POST", { restore: copy.id }))?.undo;
      if (!isCopy(undo)) throw notReady();
      window.dispatchEvent(new CustomEvent(FILE_RESTORED, { detail: liveWorker }));
      setUndo(undoing ? null : undo);
      setNote(undoing ? "Back to how it was before the restore" : `Restored from ${when(copy)}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      // Whether it went in or not: a copy may be gone from the list, and what it did to the file stands if the list can't be read.
      await load().catch(() => {});
      setBusy(false);
      setAsking(null);
    }
  }

  return (
    <>
      <Dialog
        dismissOnBackdrop
        onClose={onClose}
        className="history-sheet [--dialog-width:440px] open:flex open:flex-col open:gap-4 [&_.dialog-header]:[--icon:32px] [&_.dialog-header_p]:mt-0 [&_.dialog-header_p]:wrap-anywhere"
        icon={app && <AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
        heading="Version history"
        description={<p>{title}</p>}
      >
        {!copies && !error && (
          <SkeletonWait label="Loading its versions" className="[&_.reveal-skeleton]:flex [&_.reveal-skeleton]:flex-col [&_.reveal-skeleton]:gap-5 [&_.reveal-skeleton]:pl-6 [&_.reveal-skeleton]:py-2">
            {[120, 104, 112].map((w) => (
              <span key={w} className="flex flex-col gap-2">
                <Skeleton width={w} />
                <Skeleton width={w + 48} />
              </span>
            ))}
          </SkeletonWait>
        )}
        {copies && (
          <ul className={versions} aria-label="Versions">
            <li className={version} aria-current="true">
              <span className={versionText}>
                <span>Current version</span>
                <small role="status">{note || "What everyone on it sees"}</small>
              </span>
              {undo && copies.some((c) => c.id === undo.id) && (
                <Button className="secondary" disabled={busy} onClick={() => void restore(undo, true)}>
                  Undo
                </Button>
              )}
            </li>
            {copies.map((c) => (
              <li key={c.id} className={version} data-copy={c.id}>
                <span className={versionText}>
                  <span>{dayAndTime(c.at).join(", ")}</span>
                  <small>{reason(c, copies)}</small>
                </span>
                <Button className="secondary" aria-haspopup="dialog" disabled={busy} onClick={() => setAsking(c)} aria-label={`Restore the version from ${when(c)}`}>
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        )}
        <form method="dialog" className={`${dialogActions} [&.dialog-actions]:m-0 [&.dialog-actions]:flex-nowrap [&.dialog-actions]:gap-4`}>
          <p className={`flex-1 min-w-0 m-0 text-caption leading-caption text-pretty ${error ? "text-danger" : "text-muted-foreground"}`} role={error ? "alert" : undefined}>
            {error || (copies && (copies.length ? "Alto keeps a version before each app update and each restore, for up to 30 days." : "No earlier versions yet. Alto keeps one before each update of this file's app."))}
          </p>
          <button>Done</button>
        </form>
      </Dialog>
      {/* Beside the sheet, not in it: React passes a dialog's close up to an outer dialog's onClose. */}
      {asking && (
        <ConfirmDialog
          title="Restore this version?"
          text={`Everyone on ${title} goes back to the version from ${when(asking)}. What's there now stays in the version history. Sharing and attachments don't change.`}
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
