import { getApp } from "../../apps/records/store";
import type { AppSummary } from "../../apps/records/model";
import { guestOf, loadAccount } from "../../account/session";
import { isCloudDraft, saveFile } from "../picker/picker";
import { OPEN_SHARE, type ShareAsk } from "../../shell/shell-actions";

/** Where each live file was opened from, when it was a share link (share-open.tsx): sign-in comes back there, and joins. */
export const launchLinks = new Map<string, string>();
/**
 * Opens the Share sheet on a cloud file, whose app needn't be on this device. A draft is saved first, in the Save dialog; nothing more opens when the person
 * cancels that. Throws while the cloud can't say whether it is one. A draft made without an account is shared once it is in
 * one: the sheet says so, as of a file on this device.
 */
export async function openShare(app: AppSummary, liveWorker: string, title?: string): Promise<void> {
  if (guestOf(await loadAccount())) liveWorker = "";
  else if (await isCloudDraft(liveWorker)) {
    const saved = await saveFile((app.id && (await getApp(app.id))) || { ...app, bundle: new ArrayBuffer(0) }, liveWorker, { name: title && title !== "Untitled" ? title : app.name, heading: "Save before sharing" });
    if (!saved) return;
    title = saved.name;
  }
  window.dispatchEvent(new CustomEvent<ShareAsk>(OPEN_SHARE, { detail: { app, liveWorker, ...(title ? { title } : {}) } }));
}
