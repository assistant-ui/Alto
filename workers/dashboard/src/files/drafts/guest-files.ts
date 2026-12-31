import { signIn } from "../../account/sign-in/sign-in";
import { starterKey } from "../../apps/catalog/public-apps";
import { listApps } from "../../apps/records/store";
import type { AppSummary, InstalledApp } from "../../apps/records/model";
import { guestDraftsOn, isGuestApp } from "../../lib/guest";
import { accountNow, guestOf, loadAccount, makeGuestDraft } from "../../account/session";
import { CloudError } from "../../platform/cloud/request";
import { allLiveFiles, findLiveWorkerLiveFile, getLiveFile } from "../livefile/records";
import { beginAgain } from "../livefile/hosts";
import { createLiveFile } from "../livefile/create";
import { keepGuestDrafts } from "./local-drafts";
import { firstClass } from "../picker/picker";
import { getHomeLayout } from "../../shell/home/layout";
import { getTabs } from "../../shell/tabs/tabs";
import { guestDrafts } from "./cloud-drafts";

/**
 * Whether a new file of this app that no host has begins in its page, and is made at the first change to it (makeBegun):
 * a draft without an account (guest.ts), or one the cloud couldn't be asked for (files/create.ts begunInstead), behind the switch.
 */
export const beginsInPage = (app: InstalledApp): boolean => guestDraftsOn() && !app.remote && isGuestApp(app.bundleId) && !!firstClass(app);

/**
 * Why the cloud made no draft the last time (guest-drafts, guest-limit, guest-off, guest-day), which stands for a while: a page
 * that couldn't save asks again every few seconds, and none of these changes so soon. Three drafts is over once there are
 * others here than then (`had`); a day that is given, when it is over (`until`).
 */
let noDrafts: { why: CloudError; until: number; had: string } | undefined;
const NO_DRAFTS_MS = 10 * 60_000;
/** However near the time is that the cloud names, or this clock ahead of its. */
const NO_DRAFTS_LEAST_MS = 5_000;
const draftsHere = async () => (await allLiveFiles()).flatMap((g) => (g.guest ? [g.id] : [])).sort().join();
export async function guestDraftOf(...ask: Parameters<typeof makeGuestDraft>): Promise<string> {
  const had = await draftsHere();
  if (noDrafts && Date.now() < noDrafts.until && !(noDrafts.why.code === "guest-drafts" && noDrafts.had !== had)) throw noDrafts.why;
  try {
    const id = await makeGuestDraft(...ask);
    noDrafts = undefined;
    return id;
  } catch (e) {
    if (e instanceof CloudError && e.code.startsWith("guest-")) noDrafts = { why: e, had, until: typeof e.details.until === "number" ? Math.max(e.details.until, Date.now() + NO_DRAFTS_LEAST_MS) : Date.now() + NO_DRAFTS_MS };
    throw e;
  }
}

/** The LiveWorker of the draft the cloud deleted, if known. No answer says nothing about a deletion. */
export async function draftGone(id: string): Promise<string | undefined> {
  const g = await getLiveFile(id);
  if (!g?.guest || !g.actor) return;
  if (!guestOf(await loadAccount(true))) return accountNow().status === "signed-out" ? g.actor : undefined;
  const there = await guestDrafts().catch(() => undefined);
  return there && !there.some((d) => d.id === g.actor) ? g.actor : undefined;
}

/** Leaves for the sign-in from live file `id`, back to it after: a draft deleted meanwhile is made anew then, from what its page still has. `pressed`: sign-in.ts signIn. */
export async function signInFrom(id: string, path = `/apps/${id}`, pressed = true): Promise<void> {
  const actor = await draftGone(id);
  if (actor) await beginAgain(id, actor);
  signIn(path, pressed);
}

/** Puts this device's list of the drafts made without an account in step with the cloud's: one deleted there leaves it. */
export async function readGuestDrafts(): Promise<void> {
  const account = await loadAccount();
  // Somebody signed in meanwhile, or no answer: that says nothing of the drafts here.
  if (account.status !== "signed-out") return;
  const there = account.guest ? await guestDrafts() : [];
  await keepGuestDrafts(new Set(there.map((d) => d.id)), getTabs());
  const { hidden = [] } = there.length ? await getHomeLayout() : {};
  for (const { app: did, id } of there) {
    let app: AppSummary | undefined = (await listApps()).find((a) => a.bundleId === did);
    // This browser forgot the app with its drafts, as Safari does what pages keep: its cookie stays. One the person removed is noted, and stays away.
    if (!app && !hidden.includes(starterKey(did))) {
      const { addForGuest } = await import("../../apps/catalog/catalog");
      // Signed in since: no app is added to theirs.
      if (accountNow().status !== "signed-out") return;
      // One that can't be had now is tried again as Alto next starts.
      app = await addForGuest(did).catch(() => undefined);
    }
    if (app && !(await findLiveWorkerLiveFile(app.id, id))) await createLiveFile(app, { kind: "cloud", actor: id, from: "home", guest: true, who: null });
  }
}
