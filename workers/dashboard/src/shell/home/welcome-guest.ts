// "Continue as guest" on Welcome opens what a guest came for: the draft they had here last, or else a new Canvas board,
// which nothing is made for before they draw. Home is what they are on until then, and where they stay when Alto has no
// room for one more draft today, or can't say. The page has Welcome in it before any of the scripts, so a press that came
// before this is waiting (welcome-page.ts), and Welcome goes by itself if this takes too long.
import { loadAccount } from "../../account/session";
import { catalogEntry, storeApp } from "../../apps/catalog/catalog";
import { CANVAS_ENTRY, STARTERS } from "../../apps/catalog/public-apps";
import { getApp } from "../../apps/records/store";
import { newFile } from "../../files/create";
import { guestDrafts, roomForDraft } from "../../files/drafts/cloud-drafts";
import { readGuestDrafts } from "../../files/drafts/guest-files";
import { listLiveFiles, sortRecent } from "../../files/livefile/records";
import { guestDraftsOn } from "../../lib/guest";
import { addedByPerson } from "../../runtime/permissions/first-open";
import { OPEN_LIVE_FILE } from "../shell-actions";

async function add(entry: (typeof STARTERS)[number]): Promise<string> {
  const { id } = await storeApp(catalogEntry(entry)!);
  await addedByPerson(id);
  return id;
}

/** The live file they go to; undefined: they stay on Home. */
async function guestFile(): Promise<string | undefined> {
  const account = await loadAccount();
  if (account.status !== "signed-out" || !guestDraftsOn()) return undefined;
  if (account.guest) {
    // This browser may have lost the apps they are of, and kept the cookie.
    const theirs = new Set((await guestDrafts()).map((d) => d.app));
    for (const entry of STARTERS) if (theirs.has(entry.id)) await add(entry);
    await readGuestDrafts();
  }
  const [had] = sortRecent((await listLiveFiles()).filter((g) => g.guest || g.unmade));
  if (had) return had.id;
  if (!(await roomForDraft())) return undefined;
  return newFile((await getApp(await add(CANVAS_ENTRY)))!);
}

const welcome = document.querySelector<HTMLDialogElement>("#welcome[open]");
const button = welcome?.querySelector<HTMLElement>("[data-guest]");

async function go() {
  const id = await guestFile().catch(() => undefined);
  // Closed meanwhile: they are on Home, and stay.
  if (!welcome!.open) return;
  if (id) window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
  welcome!.close();
}

if (button?.ariaBusy) void go();
else button?.addEventListener("click", () => void go(), { once: true });
