// Drafts: files on the Alto cloud that are in none of the person's folders until they save them. Alto itself saves them,
// for every app: ⌘S or Ctrl+S (in an app that does nothing with the key, sandbox.ts alto:save-key, or in the shell), the
// Save over a draft's page (files/drafts/save-bar.tsx), Share, and Move in Files.
import { useEffect, useState } from "react";
import { getApp } from "../../apps/records/store";
import type { InstalledApp } from "../../apps/records/model";
import { backendApp } from "../../runtime/backend/app";
import { isBlank } from "../../runtime/live-workers/files";
import { accountNow, guestOf, loadAccount } from "../../account/session";
import type { TabFile } from "../../agents/sessions/file-agents";
import { followEntry } from "../browser/drive-entry";
import { getLiveFile, liveFilesOf, onLiveFilesChanged, takeSpare, updateLiveFile } from "../livefile/records";
import { cloudSignIn } from "../../runtime/live-workers/hosts";
import { CLOUD, parseLiveWorkerId } from "../../lib/live-workers/model";
import { classesOf, currentPick, saveFile, classMovedTo } from "../picker/picker";
import { failed, say } from "../../lib/say";
import { onTabsClosed, openAnywhere } from "../../shell/tabs/tabs";

/**
 * Whether New makes a draft of this app at once, asking nothing: an app of documents. Not one with a home file
 * (alto.home: its file is a place the person comes back to, a community or a log, not one of many), nor one whose files
 * are servers (alto.placement "server": a repository others reach by its address): those ask for a name and a place.
 */
export const startsAsDraft = (app: InstalledApp): boolean => !!app.extension && !app.home && app.placement !== "server" && !app.remote && classesOf(app).length > 0;

/**
 * The tabs whose files were drafts when last read, or were just made as one (files/create.ts newOf), kept on this device: such
 * a page has its Save once its file is read here, before the cloud answers. The newest MOST of them. Every window
 * of Alto writes it, so it is read afresh each time, and a change in one is heard in the others (`storage`).
 */
const KEPT = "alto:drafts";
const MOST = 100;
/** The list while the browser keeps nothing: for this page only. */
let unkept: string[] = [];

function keptDrafts(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEPT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((id) => typeof id === "string") : [];
  } catch {
    return unkept;
  }
}

/** Notes whether the file of tab `id` (its live file) is a draft. */
export function noteDraft(id: string, is = true): void {
  const drafts = keptDrafts();
  if (drafts.includes(id) === is) return;
  unkept = [...drafts.filter((d) => d !== id), ...(is ? [id] : [])].slice(-MOST);
  try {
    localStorage.setItem(KEPT, JSON.stringify(unkept));
  } catch {
    // For this page only.
  }
}

// A draft's tab closed here: New may hand it out again. Not offline: what was done in it may not have reached the cloud.
onTabsClosed((ids) => {
  if (!navigator.onLine) return;
  const drafts = keptDrafts();
  for (const id of ids) if (drafts.includes(id)) void updateLiveFile(id, { spare: Date.now() }).catch(() => {});
});

/** How long a draft's tab is closed before New hands it out again: its frame's last saves have landed (AppView LINGER_MS). */
const SETTLED_MS = 10_000;

/**
 * A draft of `app` made here and left blank, for New to open instead of making another: closed in every window of this
 * browser, and blank for sure, as the cloud reads it (app-runner.ts #blank). Taken once: two presses of New, in any
 * windows, never get the same one. Undefined when there is none, or it can't be told: New makes one.
 */
export async function takeBlank(app: InstalledApp): Promise<string | undefined> {
  const spares = (await liveFilesOf(app.id)).filter((g) => g.spare && g.actor && Date.now() - g.spare > SETTLED_MS);
  // Two at most: New doesn't wait for a long list of drafts with something in them.
  for (const g of spares.slice(0, 2)) {
    if (await openAnywhere(g.id)) continue;
    const blank = await isBlank(backendApp(app), g.actor!);
    if (blank === undefined) return undefined;
    // One that isn't blank is never asked about again.
    if ((await takeSpare(g.id, g.spare!)) && blank) {
      noteDraft(g.id);
      return g.id;
    }
  }
}

/** What asks to sign in to keep a draft made without an account (guest-draft.tsx). */
export const KEEP = "alto:keep-draft";
const askToKeep = (id: string) => void window.dispatchEvent(new CustomEvent(KEEP, { detail: id }));

/** Whether the file of tab `id` is a draft, which only its owner has: read again as files change here and as Alto gets the focus back (it may have been saved elsewhere). */
export function useIsDraft(id: string, file: TabFile | null): boolean {
  const lw = file?.lw;
  const [draft, setDraft] = useState(() => keptDrafts().includes(id));
  useEffect(() => {
    let last = keptDrafts().includes(id);
    setDraft(last);
    if (!lw) return;
    const known = (is: boolean) => {
      noteDraft(id, is);
      setDraft((last = is));
    };
    // Only the cloud has drafts.
    if (parseLiveWorkerId(lw)?.host !== CLOUD) return known(false);
    // Until it is read, what was known stands.
    // Without an account nothing lists it, and it is one till somebody signs in (guest.ts).
    const entry = followEntry(lw, () => (file) => {
      if (file || !guestOf(accountNow())) known(file?.draft === true);
    });
    // Another window saved it, or made it: shown at once.
    const heard = (e: StorageEvent) => {
      const is = keptDrafts().includes(id);
      if (e.key !== KEPT || is === last) return;
      setDraft((last = is));
    };
    window.addEventListener("storage", heard);
    const offFiles = onLiveFilesChanged(entry.read);
    return () => {
      entry.stop();
      offFiles();
      window.removeEventListener("storage", heard);
    };
  }, [id, lw]);
  return draft;
}

/**
 * Save, for the file tab `id` runs: a draft's name and folder are asked; any other file is saved already, and that is
 * said. Nothing for an app without files, or while one of the shell's file dialogs is up.
 */
export async function saveTab(id: string): Promise<void> {
  if (currentPick()) return;
  const file = await getLiveFile(id);
  if (!file) return;
  const app = await getApp(file.app);
  if (!app?.extension) return;
  // A draft made without an account: keeping it takes one. Signed in, this tab is back on it, and it is the person's.
  if (file.guest && (await loadAccount()).status === "signed-out") return askToKeep(id);
  if (!file.actor) {
    if (file.unmade) return say("Nothing to save yet");
    if (file.live) return say("Saved");
    if ((await loadAccount()).status !== "signed-out") return say("Saved on this device");
    // Signing in moves only some apps' files (files/move-to-host.ts moveToHost).
    return say(file.kind === "local" && classMovedTo(app) ? `Saved in this browser. ${cloudSignIn()} to keep it in your account.` : "Saved in this browser");
  }
  try {
    if (await saveFile(app, file.actor, { name: file.title && file.title !== "Untitled" ? file.title : app.name })) say("Saved");
  } catch (e) {
    failed(e);
  }
}
