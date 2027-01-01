// "Continue as guest" on Welcome opens what a guest came for: the board they began here, or else a new one in Canvas, which
// nothing is made for before they draw. Home is what they are on until then, and where they stay when Alto has no
// room for one more draft, which it says there, or doesn't answer. The page has Welcome in it before any of the scripts, so a press that came
// before this is waiting (welcome-page.ts), and Welcome goes by itself if this takes too long. A browser with a guest's
// cookie never gets Welcome (the Worker's mayBeFirst): its drafts are read as Alto starts (readGuestDrafts).
import { loadAccount } from "../../account/session";
import { addForGuest } from "../../apps/catalog/catalog";
import { CANVAS_ENTRY } from "../../apps/catalog/public-apps";
import { newFile } from "../../files/create";
import { roomForDraft } from "../../files/drafts/cloud-drafts";
import { listLiveFiles, sortRecent } from "../../files/livefile/records";
import { guestDraftsOn } from "../../lib/guest";
import { say } from "../panels/say";
import { OPEN_LIVE_FILE } from "../shell-actions";

const welcome = document.querySelector<HTMLDialogElement>("#welcome[open]");
const button = welcome?.querySelector<HTMLElement>("[data-guest]");

/** True of each reason: the day's share, no place left, or drafts switched off. */
const NO_ROOM = "Alto can't make a board here without an account right now. Sign in to make one.";

/** The live file they go to; undefined: they stay on Home. */
async function guestFile(): Promise<string | undefined> {
  if ((await loadAccount()).status !== "signed-out" || !guestDraftsOn()) return undefined;
  const [had] = sortRecent((await listLiveFiles()).filter((g) => g.guest || g.unmade));
  if (had) return had.id;
  if (!(await roomForDraft())) return void say(NO_ROOM);
  const app = await addForGuest(CANVAS_ENTRY.id);
  // Closed while Canvas came: no board nobody saw open.
  return welcome!.open ? newFile(app!) : undefined;
}

async function go() {
  const id = await guestFile().catch(() => undefined);
  // Closed meanwhile: they are on Home, and stay.
  if (!welcome!.open) return;
  if (id) window.dispatchEvent(new CustomEvent(OPEN_LIVE_FILE, { detail: id }));
  welcome!.close();
}

if (button?.ariaBusy) void go();
else button?.addEventListener("click", () => void go(), { once: true });
