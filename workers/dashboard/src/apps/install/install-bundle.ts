import { equal, sha256Hex } from "../../../../../packages/app-bundle/src/swbn/digest";
import { readBundleMeta } from "../../../../../packages/shell/src/bundle-meta";
import { committed, req, store } from "../../platform/storage/db";
import { createSigningKey, hasKey, sawBuild, signBuild } from "./signing";
import { labelForId, parseDid } from "../../../../../packages/app-bundle/src/swbn/identity";
import { isSigned, isWebBundle, namedBundle, parseSignedBundle, toAppBundle } from "../../../../../packages/app-bundle/src/swbn/integrity";
import { manifestDid, readManifest } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { compareReleases, releaseLabel } from "../../../../../packages/app-bundle/src/swbn/release";
import { bundleHash, verifyBundle, type VerifiedBundle } from "../../../../../packages/app-bundle/src/swbn/verify";
import { didSource, keepPin, pinRefuses } from "./app-source";
import { removalLock, removalOf } from "../records/remove-app";
import { type InstalledApp, movedFromOf, type UpdateState, type AppSource, type AppSummary, type Provenance, summarize, manifestFields, heldAfter } from "../records/model";
import { type Opened, broughtMarks } from "./opened";
import { addApp, readApps, appWithBundleId, notifyAppsChanged, getApp } from "../records/store";
import { getHomeLayout } from "../../shell/home/layout";
import { showOnHome } from "../../shell/home/actions";
import { quotedName } from "../../../../../packages/protocol/src/shown-name";

/** Pushes, dev apps and forks are made here; files and URLs come from elsewhere. */
function madeHere(source: AppSource | undefined): boolean {
  return source?.kind === "push" || source?.kind === "dev" || source?.kind === "fork";
}

function provenanceFor(source: AppSource | undefined): Provenance {
  return madeHere(source) ? "created" : "imported";
}

function readMetaOrThrow(bundle: Uint8Array) {
  try {
    return readBundleMeta(bundle);
  } catch (error) {
    throw new Error(
      `Not a valid Web Bundle: ${error instanceof Error ? error.message : error}`,
    );
  }
}

/**
 * The sandbox's install checks (verifyBundle), run by the shell on a signed bundle before it is stored
 * or offered in a prompt: every signature valid, alto.did its DID, a release a sandbox runs, and a signer among the
 * keys its DID lists now (the did:key itself, or the did:web or did:plc document). The sandbox checks again, against
 * the keys its DID lists then, before it runs anything.
 */
export async function verifySigned(bytes: Uint8Array): Promise<VerifiedBundle> {
  const did = parseSignedBundle(bytes).did;
  if (!parseDid(did)) throw new Error(`${quotedName(did, 200)} is not a supported DID (did:key, did:web or did:plc).`);
  return verifyBundle(bytes);
}

/**
 * Turns dropped, fetched or pushed bytes into a signed bundle with a
 * supported DID. Unsigned .wbn files are signed here with a new key (or
 * `reuseKey`, the did:key of the app being updated). Every bundle then
 * passes the sandbox's install checks (verifySigned), so nothing reaches the
 * store that its sandbox would refuse for who signed it. `verified` is that
 * check's answer for these same signed bytes, when the caller ran it already
 * (an update, checked before its sandbox stores it: an update's stage).
 */
async function prepare(bytes: Uint8Array, reuseKey?: string, verified?: VerifiedBundle) {
  let bundle = bytes;
  let signedHere: string | undefined;
  if (!isSigned(bytes)) {
    if (!isWebBundle(bytes)) throw new Error("Not an app bundle (.wbn).");
    // An unsigned bundle names a key this device holds only as the update of that key's app (reuseKey): anyone can
    // write any alto.did, and signed here it would run as that app, with its data and grants (AUI-888).
    const declared = manifestDid(bytes);
    if (declared && declared !== reuseKey) {
      throw new Error(
        `This app's manifest says it is ${declared} (alto.did). Install the bundle its publisher signed, or remove alto.did to install it as your own app.`,
      );
    }
    // Each bundle signed here is the next build of its key (signBuild), as `alto dev` does. A fork's author may save it.
    signedHere = reuseKey ?? (await createSigningKey(true));
    bundle = await signBuild(bytes, signedHere);
  }
  const { inner, identity, manifest } = verified ?? (await verifySigned(bundle));
  // A did:key app whose key this device holds (a promoted dev app).
  if (!signedHere && identity.method === "key" && (await hasKey(identity.id))) {
    signedHere = identity.id;
    // Maybe signed in another browser with the same key (release-key.ts).
    if (manifest.build) await sawBuild(identity.id, manifest.build);
  }
  const data = toBuffer(bundle);
  const { name, icon } = readMetaOrThrow(inner);
  const [key, hash] = await Promise.all([labelForId(identity.id), sha256Hex(data)]);
  return {
    fields: { key, bundleId: identity.id, signedHere, bundle: data, hash, size: data.byteLength, icon, ...manifestFields(manifest) },
    signedNow: !isSigned(bytes),
    name,
    manifest,
  };
}

function toBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function fileName(source: AppSource) {
  return source.value.replace(/[?#].*$/, "").replace(/^.*\//, "").replace(/\.s?wbn$/i, "");
}

/**
 * Brings an app's code in. A signed bundle whose id is already here updates
 * that app instead, so its origin and data stay.
 * It makes no file: opening the app does.
 */
export async function installBundle(bytes: ArrayBuffer, source: AppSource, { opened }: { opened?: Opened } = {}): Promise<AppSummary> {
  const input = new Uint8Array(bytes);
  if (isSigned(input)) {
    const id = parseSignedBundle(input).did;
    const existing = await appToInstallOver(id);
    if (existing) {
      return replaceBundle(existing.id, bytes, source, { installing: true, opened });
    }
    const moved = await movedFrom(id);
    if (moved) return moved;
  }
  const { fields, signedNow, name, manifest } = await prepare(input);
  const app: InstalledApp = {
    id: crypto.randomUUID(),
    ...fields,
    provenance: signedNow
      ? provenanceFor(source)
      : fields.bundleId.startsWith("did:key:") && (source.kind === "push" || source.kind === "dev")
        ? "created"
        : undefined,
    name: name ?? fileName(source),
    // A file this device signed stays a file: dropping the same one again finds it (alreadyHere).
    source: fields.signedHere ? source : didSource(source, fields.bundleId, manifest.update),
    addedAt: Date.now(),
    install: crypto.randomUUID(),
    ...(opened ? broughtMarks(await getHomeLayout(), fields.bundleId, opened) : {}),
  };
  Object.assign(app, await (await import("../../runtime/sandbox/origins")).newPlacement(app));
  // Another install of this DID got here first (a second open, another tab): this build updates that app instead.
  const same = await addApp(app);
  if (same) return replaceBundle(same.id, bytes, source, { installing: true, opened });
  return summarize(app);
}

/** The app here that moved from this DID, as it moved: a build of the old DID installs nothing over it. */
async function movedFrom(did: string): Promise<AppSummary | undefined> {
  const { app } = await (await import("../moves/did-moves")).movedApp(did);
  return app && app.bundleId !== did ? app : undefined;
}

/**
 * Keeps an app on the feed it was following when a new build moves that
 * feed into alto.channels: an app installed from a feed that is now the
 * "dev" channel stays on "dev". Undefined when nothing changes.
 */
function followChannel(
  existing: Pick<InstalledApp, "updateUrl" | "updates">,
  manifest: { update?: string; channels?: Record<string, string> },
): Pick<UpdateState, "channel"> | undefined {
  if (existing.updates?.channel || existing.updates?.customFeed) return undefined;
  const old = existing.updateUrl;
  if (!old || old === manifest.update) return undefined;
  const name = Object.entries(manifest.channels ?? {}).find(([, url]) => url === old)?.[0];
  return name ? { channel: name } : undefined;
}

/**
 * Replaces an installed app's bundle, keeping its id and place on the home
 * screen. An unsigned bundle is signed with the app's own key, so a key app
 * keeps its origin and data. Open copies of the app reload. A build of the
 * same DID no newer than the installed one goes in only when the app's copy
 * would run it (copyTakes: its floor, alto.minimumBuild): else it
 * would only break the app.
 * `staged`: a bundle the app's copy took already (an update's stage, which checks it against its floor and stores it),
 * with verifySigned's answer for it: neither verified nor put to the copy again.
 * `over`: the hash of the build it was made from; an app that has another by now keeps that one. When that is this very
 * build (another window put it in first), there is nothing left to do.
 * `installing`: the person installs it, so it is a new install (InstalledApp.install); `opened`: it comes without
 * that (broughtMarks).
 */
export async function replaceBundle(
  id: string,
  bytes: ArrayBuffer,
  source?: AppSource,
  { staged, over, installing = false, opened }: { staged?: VerifiedBundle; over?: string; installing?: boolean; opened?: Opened } = {},
): Promise<AppSummary> {
  // An update or a move (staged) doesn't wait for a removal, as saveHosted's doesn't: it only rewrites the record, which
  // the removal then deletes all the same, and a move holds the lock the removal's erase waits on.
  const existing = staged ? await getApp(id) : await appStillHere(id);
  if (!existing) throw new Error(`No installed app with id ${id}`);
  const input = new Uint8Array(bytes);
  if (!isSigned(input) && !existing.signedHere) {
    throw new Error(
      `${existing.name}'s updates must be signed by its publisher, and this bundle isn't signed.`,
    );
  }
  // A pinned app takes only its key's builds, asked before its copy sees this one.
  const refused = isSigned(input) ? pinRefuses(existing, parseSignedBundle(input)) : undefined;
  if (refused) throw new Error(refused);
  const { fields, signedNow, name, manifest } = await prepare(input, existing.signedHere, staged);
  const hasIt = (app: InstalledApp) => over !== undefined && app.hash === fields.hash && app.bundleId === fields.bundleId;
  if (over !== undefined && existing.hash !== over) {
    if (hasIt(existing)) return summarize(existing);
    throw new Error(`${existing.name} got another build meanwhile; it keeps that one.`);
  }
  // A build of a DID it moved from (one signed just before the move) would put it back on the copy it left.
  if (movedFromOf(existing).includes(fields.bundleId) || (existing.moving?.to === existing.bundleId && existing.moving.from === fields.bundleId)) {
    throw new Error(`${existing.name} moved to a new identity, and this build is signed as its old one.`);
  }
  if (fields.bundleId === existing.bundleId && fields.hash !== existing.hash) {
    // Another build of the app: only one its copy may run (its floor, from alto.minimumBuild, and one bundle per build
    // number that ran there), which the copy says; the Dev page's promotions, each a new build, and a feed update the
    // copy staged go in without asking again. One installed before builds (build 0) takes any build.
    if (existing.build !== undefined && source?.kind !== "dev" && !staged) {
      await (await import("../updates/apply")).copyTakes(existing, fields.bundle).catch((error: unknown) => {
        // Two browsers with the app's release key (release-key.ts) each gave a build this number.
        if (compareReleases(manifest, existing) === 0) throw new Error(`You have another version of ${existing.name} with this number already, so this file changed nothing. Its author can send it again with a higher one.`);
        throw new Error(`${existing.name} ${releaseLabel(manifest)} can't replace ${releaseLabel(existing)}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }
  // Read before the transaction it is written in, which no other wait may come into.
  const home = opened && (await getHomeLayout());
  /** The app as this build makes it, over its record `base`: its settings (updates' mode, trust) are the record's. */
  const of = (base: InstalledApp): InstalledApp => ({
    ...base,
    // Another id is another app, on another origin (placed below).
    ...(fields.bundleId !== base.bundleId ? { runsOn: undefined, trust: undefined } : {}),
    ...fields,
    provenance:
      base.provenance ??
      (signedNow ? provenanceFor(source ?? base.source) : undefined),
    name: name ?? base.name,
    source: source ? (fields.signedHere ? source : keepPin(base.source, didSource(source, fields.bundleId, manifest.update))) : base.source,
    ...(installing ? { install: crypto.randomUUID(), ...(home ? broughtMarks(home, fields.bundleId, opened!, base) : { fromLink: undefined, brought: undefined }) } : {}),
    sandbox: undefined,
    problem: undefined,
    // A re-push or a newer install supersedes what updates had found.
    updates: (base.updates || followChannel(base, manifest)) && {
      ...base.updates,
      ...followChannel(base, manifest),
      available: undefined,
      newest: undefined,
      pending: undefined,
      held: heldAfter(base.updates?.held, manifest),
    },
    pendingBundle: undefined,
    // The bundle is here now: no longer read from its host.
    bundleUrl: undefined,
    bundleHash: undefined,
    followsUrl: undefined,
    manifest: undefined,
  });
  const placement = fields.bundleId !== existing.bundleId ? await (await import("../../runtime/sandbox/origins")).newPlacement(of(existing)) : undefined;
  // Written over the record as it is now, in one transaction: one removed meanwhile stays removed, one another build
  // replaced meanwhile keeps that build, and a setting changed meanwhile (updates Off) stays.
  const write = async () => {
    const s = await store("readwrite");
    const current = (await req(s.get(id))) as InstalledApp | undefined;
    if (!current) throw new Error(`${existing.name} was removed while its new build was going in.`);
    if (current.hash !== existing.hash && hasIt(current)) return summarize(current);
    if (current.hash !== existing.hash) throw new Error(`${existing.name} got another build while this one was going in; it keeps that one.`);
    const app = { ...of(current), ...placement };
    await committed(s.put(app));
    notifyAppsChanged();
    if (current.brought && !app.brought && !opened) await showOnHome([id]);
    return summarize(app);
  };
  return staged ? write() : removalLock(id, write);
}

/**
 * Installs a bundle, or updates the app with the same id, else the one from
 * the same source (same `alto push` slot). Returns whether it updated.
 */
export async function installOrUpdate(
  bundle: ArrayBuffer,
  source: AppSource,
): Promise<{ app: AppSummary; updated: boolean }> {
  const apps = await readApps();
  const bytes = new Uint8Array(bundle);
  const id = isSigned(bytes) ? parseSignedBundle(bytes).did : undefined;
  const match =
    (id && apps.find((a) => a.bundleId === id)) ||
    apps.find(
      (a) =>
        a.source?.kind === source.kind &&
        a.source.value === source.value,
    );
  // One removed meanwhile is installed afresh.
  const here = match && (await appStillHere(match.id));
  if (here) return { app: await replaceBundle(here.id, bundle, source), updated: true };
  return { app: await installBundle(bundle, source), updated: false };
}

/**
 * The app here that this file is of, when it has this build or a newer one, a problem, or moved from the file's DID. An older build is checked as an install checks it, so a broken
 * file still says why. An unsigned file names no app: only the very file this device signed before is that app, never
 * another one, whatever its name says.
 */
export async function alreadyHere(bytes: ArrayBuffer): Promise<InstalledApp | undefined> {
  const input = new Uint8Array(bytes);
  if (isSigned(input)) {
    const signed = parseSignedBundle(input);
    const here = await appToInstallOver(signed.did);
    if (!here) {
      const moved = await movedFrom(signed.did);
      return moved && appWithBundleId(moved.bundleId);
    }
    if (here.problem) return here;
    if (here.hash === (await sha256Hex(bytes)) || (here.bundleHash && here.bundleHash === (await bundleHash(bytes)))) return here;
    if (compareReleases(readManifest(signed.bundle), here) >= 0) return undefined;
    await verifySigned(input);
    return here;
  }
  // One that names a DID is refused, or is its own app's (prepare).
  if (!isWebBundle(input) || manifestDid(input)) return undefined;
  const signedHere = (await readApps()).filter((a) => a.signedHere && a.source?.kind === "file" && isSigned(new Uint8Array(a.bundle)));
  if (!signedHere.length) return undefined;
  const { buildRewriter } = await import("../../../../../packages/app-bundle/src/pack");
  const rewrite = buildRewriter(input);
  for (const app of signedHere) {
    // As signBuild packed it for that app.
    const built = app.build === undefined ? undefined : (rewrite ?? buildRewriter(namedBundle(input, app.signedHere!)))?.(app.build);
    const packed = namedBundle(built ?? input, app.signedHere!);
    if (!equal(packed, toAppBundle(new Uint8Array(app.bundle)))) continue;
    const here = await appStillHere(app.id);
    if (here) return here;
  }
  return undefined;
}

/**
 * The app here with this DID, for an install that goes over it (installBundle, saveHosted,
 * openRemoteApp); by its id, appStillHere. One being removed (Home's Remove) is erased and then deleted, with whatever is written over it
 * meanwhile: its removal ends first, and the app is looked up again, gone or back where the removal failed.
 */
export async function appToInstallOver(bundleId: string): Promise<InstalledApp | undefined> {
  const app = await appWithBundleId(bundleId);
  const removing = app && removalOf(app.id);
  if (!removing) return app;
  await removing;
  return appWithBundleId(bundleId);
}

/**
 * The app with this id, for a write over it (replaceBundle, and those that pick replace or install by it: an alto push,
 * Developer's Promote). One being removed (Home's Remove) is erased and then deleted, with whatever is written over it
 * meanwhile: its removal ends first, and it is read again, undefined if it went.
 */
export async function appStillHere(id: string): Promise<InstalledApp | undefined> {
  await removalOf(id);
  return getApp(id);
}
