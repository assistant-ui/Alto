// What apps ask Alto about apps. alto.install(did) and alto.onInstalled(dids) are the person's store's alone (addByDid,
// watchInstalled). alto.install(bundle) is any app's: an app hands Alto a signed bundle it made or holds (Bakeoff's Play: an app an agent built). On the
// person's press in the asking app it opens at once in a tab, only opened, not added: its bar says who handed
// it over and who made it, and has Add. Without a press, Alto asks in its own prompt first. The bytes come from the
// frame, so no URL is needed: nothing in a file can be fetched by a browser, so an install link (?install=<url>) can't name
// a bundle a LiveWorker keeps.
//
// The installed app is any other app: its own sandbox origin from its DID, its manifest's alto.network for its
// backend. Only signed bundles, by a key their DID lists (checked as the sandbox checks it, before anything else): the
// identity is the publisher's, never one this device makes for it. Any other is refused before the installed apps are
// read, with the same answer whether its DID is installed or not. A bundle whose DID is installed already updates
// that app, as a drop does, which only its publisher's key can sign; unlike a drop, where
// the person chose the file, it must be newer than the installed release, and the prompt says it is an update. The very
// bundle installed (Play pressed again), or one that isn't newer, only opens the app. The asking app hears the same
// whether the app was here or not, and on which release.
import { addAsked, askToAdd, foundIn, haveOf, type Found } from "./add-question";
import { fromDidFeeds } from "./app-source";
import { listApps, onAppsChanged } from "../records/store";
import { openedHere } from "./opened";
import type { AppSource, AppSummary, InstalledApp } from "../records/model";
import { mine } from "../records/brought";
import { loadCatalog, loadUnpublished, newestBuild } from "../catalog/catalog";
import { isExploreApp } from "../catalog/public-apps";
import { appNamed } from "../updates/identities";
import { openApp } from "../../files/opening/open-app";
import type { Press } from "../../runtime/permissions/first-open";
import { installBuild } from "./install-hosted";
import { offered } from "./offered";
import { findOrCreateLiveFile } from "../../files/livefile/create";
import { failed, say } from "../../shell/panels/say";
import { CloudError } from "../../platform/cloud/request";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { storeRole } from "../catalog/store-role";
import { parseDid } from "../../../../../packages/app-bundle/src/swbn/identity";
import { isSigned } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { BUNDLE_MAX_BYTES, type UpdateEntry } from "../../../../../packages/app-bundle/src/swbn/updates";
import { compareReleases } from "../../../../../packages/app-bundle/src/swbn/release";
import { storeChecked } from "../updates/check";
import { installBundle } from "./install-bundle";
import { readBuild } from "../bundles/hosted";

/** The bytes an app hands over, as what their signed bundle says. Throws CloudError for anything that isn't a bundle signed by a key its DID lists. */
async function handed(bytes: unknown): Promise<Found> {
  if (!(bytes instanceof ArrayBuffer)) throw new CloudError("bad-request", "install(bundle) takes the bundle's bytes (an ArrayBuffer).");
  if (bytes.byteLength > BUNDLE_MAX_BYTES) throw new CloudError("too-big", "Bundles are at most 32 MB.");
  if (!isSigned(new Uint8Array(bytes))) throw new CloudError("unsigned", "Only signed bundles can be installed this way.");
  try {
    return await foundIn(bytes);
  } catch (e) {
    throw new CloudError("bad-bundle", `This bundle can't be installed: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Opens tab `id`, beside the app that asked or in its place. */
type Open = (id: string) => void;

/**
 * alto.install(bundle) from `asker`'s frame, on the person's press there (`pressed`): the app opens at once, only opened,
 * not added, with who handed it over on its record. One the person has opens as it is; a newer build of it is
 * asked about beside that, as it replaces theirs. The asking app hears the same in each case, so it can't learn which.
 * With no press: Alto's question first, and a yes adds the app, or opens the one they have; "declined"
 * after a no. Throws handed's errors.
 */
export async function takeBundle(asker: InstalledApp, bytes: unknown, pressed: boolean, open: Open): Promise<{ name: string; did: string }> {
  // Read and checked whole before the apps here are: work done only for one that is here would tell the asking app.
  const what = await handed(bytes);
  const source: AppSource = { kind: "file", value: `${what.name}.wbn` };
  const show = (app: AppSummary) => openApp(app.id).then((id) => id && open(id), failed);
  // As every other way an app is got: one offered to the team alone comes to nobody else.
  const mayHave = () => offered(what.did);
  if (pressed) {
    // Answered at once, before Alto looks whether the app is here: how long any of this takes, and what fails in it, is Alto's to say.
    void (async () => {
      await mayHave();
      const { here, have } = await haveOf(what);
      if (here && !here.brought) return show(have?.kind === "update" && (await askToAdd(what, have, asker)) ? await installBundle(bytes as ArrayBuffer, source) : here);
      const opened = { name: asker.name, did: asker.bundleId };
      const app = !here || compareReleases(what.manifest, here) > 0 ? await installBundle(bytes as ArrayBuffer, source, { opened }) : here;
      if (app === here) await openedHere(app.id, opened);
      // Its file as a link's is: the press was in the app that asked, so it waits for one of its own.
      open((await findOrCreateLiveFile(app, (files) => files[0], { from: "link" })).id);
    })().catch(failed);
  } else {
    await mayHave();
    if (!(await askToAdd(what, (await haveOf(what)).have, asker))) throw new CloudError("declined", `${what.name} wasn't installed.`);
    // It is installed, whether it opens now or not.
    await show(await addAsked(what, () => installBundle(bytes as ArrayBuffer, source)));
  }
  return { name: what.name, did: what.did };
}

/** How long after a press the app it asked for may still open by itself: later, the person is on to something else. */
const SOON_MS = 10_000;

/**
 * alto.install(did), for the person's store alone, on their press there: Alto takes the newest build from the
 * feed its own catalog names, else from the feeds in the DID's document, asks, and adds the app without
 * opening it. Alto's own Explore adds one of Alto's own lists without the question on a press it tells of (`told`), as the shell's page does,
 * also one that was only opened here so far: what the person pressed there is Alto's word already. One they have, which their store may know (watchInstalled), opens at once on a sure press
 * (framePresses), else once they say so. A team app the cloud refuses them is a no, and Alto says why.
 */
export async function addByDid(asker: InstalledApp, did: unknown, pressed: boolean, open: Open, press: Press | undefined, told: boolean): Promise<{ name: string; did: string }> {
  await mustBeStore(asker);
  if (!pressed) throw new CloudError("needs-user-gesture", "Call alto.install(did) from the person's press.");
  const id = typeof did === "string" ? parseDid(did) : undefined;
  if (!id) throw new CloudError("bad-request", "Name the app by its DID.");
  const at = async (entry: UpdateEntry) => {
    const read = await readBuild(entry, id.id);
    return read && { entry, read };
  };
  // Alto's own catalog first: some of its apps' feeds answer only the signed-in shell, and a did:key has no document to name one.
  const own = isExploreApp(asker.bundleId);
  const listedIn = (list: Awaited<ReturnType<typeof loadCatalog>>) => list.find((a) => a.id === id.id);
  const c = listedIn(await loadCatalog().catch(() => [])) ?? (own ? listedIn(await loadUnpublished().catch(() => [])) : undefined);
  const listed = c && (await newestBuild(c));
  const fromList = listed && (await at(listed.entry).catch(() => undefined));
  const got = fromList ?? (await fromDidFeeds(id.id, at).catch(() => undefined));
  if (!got) throw new CloudError("no-build", "Alto couldn't read an app at this DID.");
  const { entry, read } = got;
  const found: Found = { did: read.did, name: read.name ?? "An app", icon: read.icon, manifest: read.manifest };
  const declined = () => new CloudError("declined", `${found.name} wasn't added.`);
  await offered(found.did).catch((e: unknown) => {
    failed(e);
    throw declined();
  });
  const { here, have } = await haveOf(found);
  if (here && have?.kind === "same") {
    // One press, one app, and soon: another, or one whose feed took long, is asked about.
    const soon = press && performance.now() - press.began <= SOON_MS;
    if (!(soon && press.spend()) && !(await askToAdd(found, have, asker))) throw declined();
    const tab = await openApp(here.id);
    if (tab) open(tab);
  } else {
    // Settings says so, too, under Roles (ROLES.store's hint).
    if (own && fromList && !have && told) say(`Adding ${shownName(found.name, found.did)}…`);
    else if (!(await askToAdd(found, have, asker))) throw declined();
    await addAsked(found, async () => {
      // The very build the person was asked about, also from a feed that gives no hash.
      const app = await installBuild({ ...entry, hash: read.hash }, { allowed: offered, did: read.did });
      await storeChecked(app.id, entry, Date.now());
      return app;
    });
    say(`${shownName(found.name, found.did)} added`);
  }
  return { name: found.name, did: found.did };
}

/** The most apps a store names at once. */
const NAMED_MAX = 500;

/**
 * alto.onInstalled(dids, fn), for the person's store alone: tells `tell` which of the apps it names are the person's on this
 * device, now and as that changes, by the DIDs it named them with; none once it isn't their store. It hears of no other app.
 */
export async function watchInstalled(asker: InstalledApp, dids: unknown, tell: (here: string[]) => void): Promise<() => void> {
  await mustBeStore(asker);
  if (!Array.isArray(dids) || dids.length > NAMED_MAX || !dids.every((d) => typeof d === "string" && parseDid(d))) throw new CloudError("bad-request", `Name at most ${NAMED_MAX} apps by their DIDs.`);
  let last: string | undefined;
  const read = async () => {
    const apps = mine(await listApps());
    const here = storeRole.now()?.did === asker.bundleId ? (dids as string[]).filter((did) => appNamed(apps, did)) : [];
    if (JSON.stringify(here) !== last) tell(((last = JSON.stringify(here)), here));
  };
  const again = () => void read().catch(() => {});
  const offs = [onAppsChanged(again), storeRole.subscribe(again)];
  again();
  return () => offs.forEach((off) => off());
}

async function mustBeStore(app: InstalledApp): Promise<void> {
  if (!(await storeRole.is(app.bundleId, true))) throw new CloudError("not-store", `${app.name} isn't the person's store. They pick it in Alto's Settings, under Roles.`);
}
