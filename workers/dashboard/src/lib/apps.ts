import { copyOf } from "../../app-moves";
import { equal, sha256Hex } from "./swbn/digest";
import { readBundleMeta } from "./bundle-meta";
import { APPS, committed, done, KEYS, LIVE_FILES, META, REMOVED_PREFIX, req, store, transaction } from "./db";
import { listDevApps } from "./dev-store";
import { createSigningKey, hasKey, signBuild } from "./signing";
import { labelForId, parseDid, type MoveOp, type Trust } from "./swbn/identity";
import { isSigned, isWebBundle, namedBundle, parseSignedBundle, toAppBundle } from "./swbn/integrity";
import { manifestDid, readManifest, type Api, type Heritage, type ConnectionsInfo, type FramePermission, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";
import { bundleHash, verifyBundle, type VerifiedBundle } from "./swbn/verify";
import type { UpdateEntry, UpdateMode } from "./swbn/updates";
import { createLiveFile, liveFilesOf, type LiveFile } from "./live-files";
import { tabMemo } from "./tab-memo";
import { appBytes, appManifest, installFrom } from "./hosted";
import { asDidSource, didSource, keepPin, pinnableKey, pinnedSource, pinOf, pinRefuses } from "./app-source";
import type { RoleName } from "./roles";
import type { FolderLook } from "alto-ui/folder";
import { offered } from "./offered";
import { DRAW_ENTRY, STARTER, slotKeys, standInKeys } from "./public-apps";
import { appIcon, type HomeApp } from "./home-records";
import { removalLock, removalOf } from "./remove-app";

/** An installed app, kept in the dashboard's IndexedDB. */
export interface InstalledApp {
  id: string;
  /**
   * labelForId of its DID (labelForUrl of its URL for an app from a URL). No app runs on it since AUI-856 (that is
   * runsOn, labelIn the parent's origin): it seeds the icon's colour, names it in error reports, and is runsOn()'s
   * fallback for an app not placed yet.
   */
  key: string;
  /** The app's DID: the signed bundle's manifest's alto.did. */
  bundleId: string;
  /** The did:key of the key in this device's key store that signs it. */
  signedHere?: string;
  /**
   * did:key apps: "created" here (dev apps, alto push) or "imported" as an
   * unsigned .wbn that this device signed. Missing on older installs.
   */
  provenance?: Provenance;
  /**
   * The DIDs of the apps on alto.town it is published as (components/PublishDialog.tsx), one for each account that published
   * it from here: a DID is one person's. Only this device knows. One DID alone from before Dec 25, 2026.
   */
  publishedAs?: string[] | string;
  /** The random number of its first publish, the same whenever it is sent again and in every account's store. */
  publishing?: string;
  name: string;
  /** Icon as a data: URL, from the bundle. Missing means use a monogram. */
  icon?: string;
  /** Where the app came from. Missing on apps installed before it existed. */
  source?: AppSource;
  size: number;
  addedAt: number;
  /**
   * Which install this is: new each time the person installs the app, over the copy here too, which keeps its `id`.
   * An update, a build signed again and an open of its URL keep it. A removal names the install it is of, and never takes another (sameInstall). Missing on one
   * installed before Dec 22, 2026, until it is installed again.
   */
  install?: string;
  /**
   * A link or an address brought it here, not the person (first-open.ts): "new" until they first press in it, then
   * "pressed". Missing on an app they added themselves, and on every app from before Dec 23, 2026.
   */
  fromLink?: "new" | "pressed";
  /**
   * It is only opened, not added: a link or another app brought it, and the person hasn't pressed Add (brought.ts). It has
   * its tab and is in Recents, but isn't on Home or among their apps. Missing once they add it, and on one a link
   * brought before Dec 24, 2026, which is on Home.
   */
  brought?: Brought;
  /** The signed bundle (.wbn). */
  bundle: ArrayBuffer;
  /** SHA-256 of the bundle, hex. */
  hash?: string;
  /** What the app's sandbox origin last confirmed it holds. */
  sandbox?: SandboxState;
  /** The last error the sandbox reported, such as a failed verification. */
  problem?: string;
  /** The signed manifest's "version" (display text when `build` is set). */
  version?: string;
  /** The signed manifest's alto.build: what orders updates. */
  build?: number;
  /** The signed manifest's alto.update: where newer builds are listed (the "stable" channel). */
  updateUrl?: string;
  /** The signed manifest's alto.home: the app opens on its home file (src/lib/files.ts). */
  home?: true;
  /** The signed manifest's alto.permissions: what its frame is delegated (swbn/manifest.ts). */
  permissions?: FramePermission[];
  /** The signed manifest's alto.apis: the Alto APIs it may use. Undefined for a manifest from before it (swbn/manifest.ts declares). */
  apis?: Api[];
  /** The signed manifest's alto.network: what its backend may fetch, shown in App info (workers/cloud/egress.ts). */
  network?: "public" | string[];
  /** The signed manifest's alto.embeddable: its pages other apps may show inside theirs (src/lib/embeds.ts). */
  embeddable?: string[];
  /** The signed manifest's alto.embeddableFiles: other apps may show its files inside theirs, read-only (src/lib/embed-file.ts). */
  embeddableFiles?: true;
  /** The signed manifest's alto.movesIn: this build moves in what its frame kept for a device file (src/lib/files.ts moveToHost). */
  movesIn?: true;
  /** The signed manifest's alto.connections: what the app uses through Alto. */
  connections?: ConnectionsInfo;
  /** The signed manifest's alto.roles: the OS roles it can fill, which Settings offers it for (src/lib/roles.ts). */
  roles?: RoleName[];
  /** The signed manifest's alto.multiple: the picker picks several files, saved as a workspace (src/lib/picker.ts). */
  multiple?: true;
  /** The signed manifest's alto.extension: shown after its files' names, never part of them. An app without one may keep files too (live-files.ts isAppItself). */
  extension?: string;
  /** The signed manifest's alto.startPage: it draws its own start page, so without a file it runs (src/start). */
  startPage?: true;
  /** The signed manifest's alto.placement: "server" when its files work best on an always-on host (the New dialog warns on a device). */
  placement?: "server";
  /** The signed manifest's alto.channels: more feeds by name, like beta. */
  channels?: Record<string, string>;
  /** The signed manifest's alto.heritage: the apps it was forked from, oldest first. Shown as credit, nothing more. */
  heritage?: Heritage[];
  /** OS updates for this app (src/lib/updates.ts). */
  updates?: UpdateState;
  /** A whole update queued for the next launch. Hosted updates store only `updates.pending` metadata. */
  pendingBundle?: ArrayBuffer;
  /**
   * An app from a URL (src/lib/remote.ts): `bundleId` is the URL, `bundle`
   * is empty, and the sandbox serves the URL's server. No signature, no
   * updates (it is always what the server serves), no cloud backend.
   */
  remote?: { url: string; start: string };
  /**
   * An app its host serves (src/lib/hosted.ts): a signed bundle read from this URL (one streamed GET when cold, by range
   * for the gaps) and checked against its signed head (src/lib/swbn/range.ts). `bundle` is empty: the code stays
   * on its host, and the sandbox caches each file it checks, so the app opens offline once it has run. Its identity is
   * the DID that signed it, as for any bundle, and its backend, LiveWorkers and updates work as for an installed app.
   */
  bundleUrl?: string;
  /** An app its host serves: its build hash, what hosts and share links call its hash. */
  bundleHash?: string;
  /**
   * An app its host serves, from an "Open by URL" of a .wbn: a new version is whatever the URL serves next, so each
   * launch reads its head again. Otherwise the URL is pinned to `bundleHash` and updates come from the app's feed.
   */
  followsUrl?: true;
  /** An app its host serves: its signed manifest as read when it was opened (there are no bytes here to read it from). */
  manifest?: ManifestInfo;
  /**
   * The label of the origin the app runs on in this Alto: labelInSalted(bundleId, Alto's origin, this install's salt),
   * or labelIn(bundleId, Alto's origin) for an app that doesn't salt (src/lib/origins.ts). Missing or any other: an old
   * label, which bootTarget places anew before the app boots.
   */
  runsOn?: string;
  /**
   * What its sandbox origin checks its keys against, kept here (swbn/identity.ts Trust): the identity the sandbox last
   * verified, with the DID's keys and when its DID was last read. Sent with every boot (sandboxTrust); the boot page
   * answers with the next. It outlives the origin's data. (Which builds may run there, the origin keeps itself.)
   */
  trust?: Trust;
  /** A draft apps may change (alto.drafts), as it runs in Developer: what Alto calls them. Never on an app kept here. */
  changedBy?: string;
  /**
   * A move of the app to another DID this device is carrying out: one the host committed (src/lib/did-moves.ts), or, to
   * a did:key, an app made here moving to its new key (src/lib/device-moves.ts). `error`: why its last try failed; and
   * `retryAt`, a did:key's, when it is tried again. Until it finishes the app stays on `from`.
   */
  moving?: { from: string; to: string; proof?: string; op?: MoveOp; error?: string; retryAt?: number };
  /**
   * Every DID the app ran as before the one it runs as now, oldest first (src/lib/did-moves.ts): the copy of each keeps
   * the app's data from then until the app is removed, which erases them (origins.ts formerOriginsOf). Read it with
   * movedFromOf: a record from before Dec 19, 2026 has the last one alone, as a string.
   */
  movedFrom?: string[] | string;
  /**
   * Records from Dec 18 and 19, 2026 (c00c92751) also kept each origin a relabel or a DID move left; only the DIDs they
   * name are read (movedFromOf), the origins and keys being found again from those. Never written now.
   */
  formerOrigins?: { bundleId?: unknown }[];
}

/** Every DID `app` ran as before its own, oldest first: movedFrom, as the record has it in any of its shapes. */
export function movedFromOf(app: Pick<InstalledApp, "bundleId" | "movedFrom" | "formerOrigins">): string[] {
  const moved = typeof app.movedFrom === "string" ? [app.movedFrom] : Array.isArray(app.movedFrom) ? app.movedFrom : [];
  const kept = (app.formerOrigins ?? []).flatMap((o) => (typeof o?.bundleId === "string" ? [o.bundleId] : []));
  return [...new Set([...kept, ...moved])].filter((did) => typeof did === "string" && did !== app.bundleId);
}

/**
 * What the app's boot page checks its keys against (InstalledApp.trust). An app from before the shell kept one: no
 * identity, so the sandbox reads and checks the bundle as on a first install. That path goes
 * after Dec 19, 2026: `trust` becomes required. Which builds may
 * run there is the origin's own record (workers/sandbox/src/boot.ts checkRan).
 */
export function sandboxTrust(app: Pick<InstalledApp, "trust">): Trust {
  return app.trust ?? {};
}

/** True if the app's code isn't kept here: an app from a URL, or an app its host serves. */
export function bundleless(app: Pick<InstalledApp, "remote" | "bundleUrl">): boolean {
  return !!app.remote || !!app.bundleUrl;
}

/** What Alto knows about an app's updates. */
export interface UpdateState {
  /** auto (the default) installs updates, ask offers them, off never checks. */
  mode?: UpdateMode;
  /** When the update manifest was last fetched, successful or not. */
  lastCheck?: number;
  /** The feed check that started last, in any window (updates.ts checkForUpdate): only its answer is kept. */
  check?: string;
  /** Why the last check or update failed; the installed version stays. */
  lastError?: string;
  /**
   * The channel this device follows: a name from the manifest's
   * alto.channels. Missing (or "stable") is alto.update.
   */
  channel?: string;
  /** A feed URL typed in App info ("Custom feed URL…"); wins over `channel`. */
  customFeed?: string;
  /** An offered build. */
  available?: UpdateEntry;
  /**
   * A verified update queued for the next launch. Hosted builds keep their URL (`src`). `name` and `icon` are the
   * build's own (asQueued); no name on one queued before Dec 23, 2026.
   */
  pending?: { version: string; build?: number; hash: string; src?: string; name?: string; icon?: string };
  /** The last update that was applied. */
  updated?: { from?: string; fromBuild?: number; version: string; build?: number; at: number };
  /**
   * A newer build whose alto.network lists hosts the installed one doesn't (`hosts`, "public" for any): held until
   * the person allows it as the app opens (updates.ts askHeld). `from` and `src` say where it is installed from then.
   */
  held?: { version: string; build?: number; hash: string; hosts: string[]; from: "feed" | "host" | "cloud"; src: string; allowed?: true };
}

/** What the sandbox origin verified, as it reported it. */
export interface VerifiedSummary {
  id: string;
  method: "key" | "web" | "plc";
  verifiedAt: number;
  signers: string[];
}

interface SandboxState {
  origin: string;
  hash: string;
  primaryPath: string;
  identity?: VerifiedSummary;
  /** The build the origin serves, as the boot page checked it: a quick open asks for this one only (sandbox.ts). */
  bundleHash?: string;
}

/**
 * Where the app came from and how it behaves under updates (src/lib/app-source.ts): "did", its DID for an app
 * got from a URL, the store or an upload with a feed to follow; a dropped or picked file with none (browsers expose
 * only its name), an `alto push` slot, a promoted dev app's name, or "Fork of <name>" for a fork made here
 * (src/lib/fork.ts); or "url", an app from a URL (a server's, no DID). Installs before AUI-964 may store a signed app's
 * URL or file name: read as its DID (stored()).
 */
export interface AppSource {
  kind: "file" | "url" | "did" | "push" | "dev" | "fork";
  value: string;
  /**
   * A fork made here: the DID of the app it was forked from, as the shell wrote it down when it made the fork
   * (src/lib/fork.ts). This record, never the bundle's own alto.heritage, says whose fork an app is (file-fork.ts).
   */
  of?: string;
}

/** How an app that is only opened came here (InstalledApp.brought). `by`: the app that handed it over (app-install.ts); none for a link. */
export interface Brought {
  at: number;
  by?: { name: string; did: string };
  /** The person closed its bar. */
  quiet?: true;
  /** They were told, as its tab closed, how long it stays. */
  told?: true;
}

export type AppSummary = Omit<InstalledApp, "bundle" | "pendingBundle"> & {
  /** Its manifest's description: what the app is, in a line. Read from the bundle for the list, never stored. */
  description?: string;
};

/**
 * Where an app came from, as App info shows it (src/lib/app-source.ts): its DID for an app got from a URL, the store
 * or an upload with a feed; "Uploaded file" for an upload with none; else what it was (a push slot, a dev app, a fork, a
 * server's URL), falling back to its name.
 */
export function sourceLabel(app: Pick<InstalledApp, "name" | "source">): string {
  if (app.source?.kind === "file") return "Uploaded file";
  return app.source?.value || app.name;
}

/**
 * A build made on this machine: an `alto push` slot (or an `alto dev` slot, which it pushed before it served its builds
 * itself, pages/DevRun.tsx), or a Dev page app. Its tab says "dev".
 */
export function isDevBuild(app: Pick<InstalledApp, "source">): boolean {
  return app.source?.kind === "push" || app.source?.kind === "dev";
}

/** The id of an app `alto dev` serves starts with this (dev-run.ts). */
export const DEV_RUN = "dev-run-";

/** Whether an app is one `alto dev` serves: half-written, on its developer's own page. */
export const isDevRun = (app: Pick<InstalledApp, "id">): boolean => app.id.startsWith(DEV_RUN);

type Provenance = "created" | "imported";

/** Pushes, dev apps and forks are made here; files and URLs come from elsewhere. */
function madeHere(source: AppSource | undefined): boolean {
  return source?.kind === "push" || source?.kind === "dev" || source?.kind === "fork";
}

function provenanceFor(source: AppSource | undefined): Provenance {
  return madeHere(source) ? "created" : "imported";
}

/** A file name for an app's bundle: "<name>-<version>.wbn". */
export function appFileName(app: Pick<AppSummary, "name" | "version">): string {
  const slug = app.name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "app";
  return `${slug}-${app.version ?? "0"}.wbn`;
}

/**
 * Saves the app's stored bundle, unchanged: the bundle its origin verified.
 * A did:key app keeps its DID and origin wherever it is installed next.
 */
export async function downloadApp(id: string): Promise<void> {
  const app = await getApp(id);
  if (!app) throw new Error(`No installed app with id ${id}`);
  // An app its host serves: its bundle from there, checked.
  const bytes = await appBytes(app);
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = appFileName(app);
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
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
 * The sandbox's install checks (verifyBundle, swbn/verify.ts), run by the shell on a signed bundle before it is stored
 * or offered in a prompt: every signature valid, alto.did its DID, a release a sandbox runs, and a signer among the
 * keys its DID lists now (the did:key itself, or the did:web or did:plc document). The sandbox checks again, against
 * the keys its DID lists then, before it runs anything.
 */
export async function verifySigned(bytes: Uint8Array): Promise<VerifiedBundle> {
  const did = parseSignedBundle(bytes).did;
  if (!parseDid(did)) throw new Error(`"${did}" is not a supported DID (did:key, did:web or did:plc).`);
  return verifyBundle(bytes);
}

/**
 * Turns dropped, fetched or pushed bytes into a signed bundle with a
 * supported DID. Unsigned .wbn files are signed here with a new key (or
 * `reuseKey`, the did:key of the app being updated). Every bundle then
 * passes the sandbox's install checks (verifySigned), so nothing reaches the
 * store that its sandbox would refuse for who signed it. `verified` is that
 * check's answer for these same signed bytes, when the caller ran it already
 * (an update, checked before its sandbox stores it: stage in updates.ts).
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
    // Each bundle signed here is the next build of its key (signBuild), as `alto dev` does.
    signedHere = reuseKey ?? (await createSigningKey());
    bundle = await signBuild(bytes, signedHere);
  }
  const { inner, identity, manifest } = verified ?? (await verifySigned(bundle));
  // A did:key app whose key this device holds (a promoted dev app).
  if (!signedHere && identity.method === "key" && (await hasKey(identity.id))) signedHere = identity.id;
  return {
    bundle: toBuffer(bundle),
    bundleId: identity.id,
    label: await labelForId(identity.id),
    signedHere,
    /** The input was unsigned and this device signed it. */
    signedNow: !isSigned(bytes),
    meta: readMetaOrThrow(inner),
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
 * The app by the name and icon of its queued update, which it opens as: what Home, Search and every list show, as the
 * App Store does. An open file's tab keeps the installed build's until it moves, as its page still says that name.
 */
export function asQueued<T extends Pick<InstalledApp, "name" | "icon" | "updates">>(app: T): T {
  const pending = app.updates?.pending;
  return pending?.name ? { ...app, name: pending.name, icon: pending.icon } : app;
}

function summarize(app: InstalledApp): AppSummary {
  const { bundle: _, pendingBundle: __, ...summary } = asQueued(app);
  const description = appManifest(app).description;
  return description ? { ...summary, description } : summary;
}

/** The marks of an app that something else than the person brings (first-open.ts, brought.ts). One that is on their Home already, from another device, is theirs. */
export async function broughtMarks(did: string, by?: Brought["by"]): Promise<Pick<InstalledApp, "fromLink" | "brought">> {
  const theirs = ((await getHomeLayout()).away ?? []).some(({ app }) => copyOf([{ bundleId: app.did }], did));
  return { fromLink: "new", ...(theirs ? {} : { brought: { at: Date.now(), ...(by && { by }) } }) };
}

/**
 * Brings an app's code in. A signed bundle whose id is already here updates
 * that app instead, so its origin and data stay.
 * It makes no file: opening the app does (src/lib/files.ts).
 */
export async function installBundle(bytes: ArrayBuffer, source: AppSource, { fromLink = false, by }: { fromLink?: boolean; by?: Brought["by"] } = {}): Promise<AppSummary> {
  const input = new Uint8Array(bytes);
  if (isSigned(input)) {
    const id = parseSignedBundle(input).did;
    const existing = await appToInstallOver(id);
    if (existing) {
      return replaceBundle(existing.id, bytes, source, { installing: true, fromLink });
    }
    const moved = await movedFrom(id);
    if (moved) return moved;
  }
  const ready = await prepare(input);
  const app: InstalledApp = {
    id: crypto.randomUUID(),
    key: ready.label,
    bundleId: ready.bundleId,
    signedHere: ready.signedHere,
    provenance: ready.signedNow
      ? provenanceFor(source)
      : ready.bundleId.startsWith("did:key:") && (source.kind === "push" || source.kind === "dev")
        ? "created"
        : undefined,
    name: ready.meta.name ?? fileName(source),
    icon: ready.meta.icon,
    // A file this device signed stays a file: dropping the same one again finds it (alreadyHere).
    source: ready.signedHere ? source : didSource(source, ready.bundleId, ready.manifest.update),
    size: ready.bundle.byteLength,
    addedAt: Date.now(),
    install: crypto.randomUUID(),
    ...(fromLink ? await broughtMarks(ready.bundleId, by) : {}),
    bundle: ready.bundle,
    hash: await sha256Hex(ready.bundle),
    ...manifestFields(ready.manifest),
  };
  Object.assign(app, await (await import("./origins")).newPlacement(app));
  // Another install of this DID got here first (a second open, another tab): this build updates that app instead.
  const same = await addApp(app);
  if (same) return replaceBundle(same.id, bytes, source, { installing: true, fromLink });
  return summarize(app);
}

/** The app here that moved from this DID, as it moved (did-moves.ts): a build of the old DID installs nothing over it. */
async function movedFrom(did: string): Promise<AppSummary | undefined> {
  const { app } = await (await import("./did-moves")).movedApp(did);
  return app && app.bundleId !== did ? app : undefined;
}

/**
 * Adds a new app's record, unless one with its DID got here since the caller looked (another tab, a second open of
 * the same app): checked and written in one transaction, so a DID is one app here. Returns that app, else undefined.
 * Every install of an app that isn't here comes through it, so here the app is back on Home if removing it (removeApp)
 * took its icon off.
 */
export async function addApp(app: InstalledApp): Promise<InstalledApp | undefined> {
  const tx = await transaction([APPS, META], "readwrite");
  const written = done(tx);
  const same = (await readApps(tx.objectStore(APPS))).find((a) => a.bundleId === app.bundleId);
  if (!same) {
    tx.objectStore(APPS).put(app);
    await putHidden(tx.objectStore(META), standInsOf(app), false);
  }
  await written;
  if (same) return same;
  notifyAppsChanged();
  return undefined;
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
 * would run it (updates.ts copyTakes: its floor, alto.minimumBuild): else it
 * would only break the app.
 * `staged`: a bundle the app's copy took already (updates.ts stage, which checks it against its floor and stores it),
 * with verifySigned's answer for it: neither verified nor put to the copy again.
 * `over`: the hash of the build it was made from; an app that has another by now keeps that one.
 * `installing`: the person installs it, so it is a new install (InstalledApp.install); `fromLink`: a link does, so the
 * app keeps the mark it has (first-open.ts).
 */
export async function replaceBundle(
  id: string,
  bytes: ArrayBuffer,
  source?: AppSource,
  { staged, over, installing = false, fromLink = false }: { staged?: VerifiedBundle; over?: string; installing?: boolean; fromLink?: boolean } = {},
): Promise<AppSummary> {
  // An update or a move (staged) doesn't wait for a removal, as saveHosted's doesn't: it only rewrites the record, which
  // the removal then deletes all the same, and a move holds the lock the removal's erase waits on (did-moves.ts).
  const existing = staged ? await getApp(id) : await appStillHere(id);
  if (!existing) throw new Error(`No installed app with id ${id}`);
  const input = new Uint8Array(bytes);
  if (!isSigned(input) && !existing.signedHere) {
    throw new Error(
      `${existing.name}'s updates must be signed by its publisher, and this bundle isn't signed.`,
    );
  }
  // A pinned app takes only its key's builds (src/lib/app-source.ts), asked before its copy sees this one.
  const refused = isSigned(input) ? pinRefuses(existing, parseSignedBundle(input)) : undefined;
  if (refused) throw new Error(refused);
  if (over !== undefined && existing.hash !== over) throw new Error(`${existing.name} got another build meanwhile; it keeps that one.`);
  const ready = await prepare(input, existing.signedHere, staged);
  // A build of a DID it moved from (one signed just before the move) would put it back on the copy it left.
  if (movedFromOf(existing).includes(ready.bundleId) || (existing.moving?.to === existing.bundleId && existing.moving.from === ready.bundleId)) {
    throw new Error(`${existing.name} moved to a new identity, and this build is signed as its old one.`);
  }
  if (ready.bundleId === existing.bundleId && (await sha256Hex(ready.bundle)) !== existing.hash) {
    // Another build of the app: only one its copy may run (its floor, from alto.minimumBuild, and one bundle per build
    // number that ran there), which the copy says; the Dev page's promotions, each a new build, and a feed update the
    // copy staged go in without asking again. One installed before builds (build 0) takes any build.
    if (existing.build !== undefined && source?.kind !== "dev" && !staged) {
      await (await import("./updates")).copyTakes(existing, ready.bundle).catch((error: unknown) => {
        throw new Error(`${existing.name} ${releaseLabel(ready.manifest)} can't replace ${releaseLabel(existing)}: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
  }
  const hash = await sha256Hex(ready.bundle);
  /** The app as this build makes it, over its record `base`: its settings (updates' mode, trust) are the record's. */
  const of = (base: InstalledApp): InstalledApp => ({
    ...base,
    // Another id is another app, on another origin (placed below).
    ...(ready.bundleId !== base.bundleId ? { runsOn: undefined, trust: undefined } : {}),
    key: ready.label,
    bundleId: ready.bundleId,
    signedHere: ready.signedHere,
    provenance:
      base.provenance ??
      (ready.signedNow ? provenanceFor(source ?? base.source) : undefined),
    name: ready.meta.name ?? base.name,
    icon: ready.meta.icon,
    source: source ? (ready.signedHere ? source : keepPin(base.source, didSource(source, ready.bundleId, ready.manifest.update))) : base.source,
    size: ready.bundle.byteLength,
    ...(installing ? { install: crypto.randomUUID(), ...(fromLink ? {} : { fromLink: undefined, brought: undefined }) } : {}),
    bundle: ready.bundle,
    hash,
    sandbox: undefined,
    problem: undefined,
    ...manifestFields(ready.manifest),
    // A re-push or a newer install supersedes what updates had found.
    updates: (base.updates || followChannel(base, ready.manifest)) && {
      ...base.updates,
      ...followChannel(base, ready.manifest),
      available: undefined,
      pending: undefined,
    },
    pendingBundle: undefined,
    // The bundle is here now: no longer read from its host.
    bundleUrl: undefined,
    bundleHash: undefined,
    followsUrl: undefined,
    manifest: undefined,
  });
  const placement = ready.bundleId !== existing.bundleId ? await (await import("./origins")).newPlacement(of(existing)) : undefined;
  // Written over the record as it is now, in one transaction: one removed meanwhile stays removed, one another build
  // replaced meanwhile keeps that build, and a setting changed meanwhile (updates Off) stays.
  const write = async () => {
    const s = await store("readwrite");
    const current = (await req(s.get(id))) as InstalledApp | undefined;
    if (!current) throw new Error(`${existing.name} was removed while its new build was going in.`);
    if (current.hash !== existing.hash) throw new Error(`${existing.name} got another build while this one was going in; it keeps that one.`);
    const app = { ...of(current), ...placement };
    await committed(s.put(app));
    notifyAppsChanged();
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
 * Adds the app whose bundle is at a URL (the App Store, install links, an agent's install). Its host serves it: read by
 * range, nothing downloaded (src/lib/hosted.ts). Downloaded and installed whole only from a URL its sandbox can't read
 * (servedFrom).
 */
export async function installFromUrl(url: string): Promise<AppSummary> {
  return installFrom(new URL(url, location.href).href, { allowed: offered });
}

/**
 * Brings in a .wbn file, however it came (dropped, picked, opened with installed Alto): a new app, or a newer build of
 * one here (`added`). A file that brings nothing new (the build that is here, an older one, or one of the DID the app moved
 * from) leaves the app as it is. An app with a problem takes its own file again, which may mend it: replaceBundle still asks its copy.
 */
export async function installFromFile(file: File): Promise<{ app: AppSummary; added: boolean }> {
  if (!/\.wbn$/i.test(file.name)) throw new Error("Only app bundles (.wbn) can be opened.");
  const bytes = await file.arrayBuffer();
  const source: AppSource = { kind: "file", value: file.name };
  const here = await alreadyHere(bytes);
  const input = new Uint8Array(bytes);
  const moved = here && isSigned(input) && parseSignedBundle(input).did !== here.bundleId;
  if (here && (moved || !here.problem)) {
    // Brought by a link before, it is one they added now.
    await (await import("./first-open")).addedByPerson(here.id);
    return { app: summarize(here), added: false };
  }
  // A file is as good as a link to it: one of an app offered to the team alone is refused the same.
  if (!here && isSigned(input)) await offered(parseSignedBundle(input).did);
  return { app: here ? await replaceBundle(here.id, bytes, source, { installing: true }) : await installBundle(bytes, source), added: true };
}

/**
 * The app here that this file is of, when it has this build or a newer one, a problem, or moved from the file's DID. An older build is checked as an install checks it, so a broken
 * file still says why. An unsigned file names no app: only the very file this device signed before is that app, never
 * another one, whatever its name says.
 */
async function alreadyHere(bytes: ArrayBuffer): Promise<InstalledApp | undefined> {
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
  const { buildRewriter } = await import("./pack");
  const rewrite = buildRewriter(input);
  for (const app of signedHere) {
    // As signBuild packed it for that app.
    const packed = namedBundle(rewrite && app.build !== undefined ? rewrite(app.build) : input, app.signedHere!);
    if (!equal(packed, toAppBundle(new Uint8Array(app.bundle)))) continue;
    const here = await appStillHere(app.id);
    if (here) return here;
  }
  return undefined;
}

/**
 * Opens an app file (a .wbn opened with Alto): no install step.
 * Its code is brought in as a drop's is, and the app's most recent live file opens, or a new one
 * in Recent. Returns the live file's id.
 */
export async function openFile(file: File): Promise<string> {
  const { app } = await installFromFile(file);
  const liveFile = (await liveFilesOf(app.id))[0] ?? (await createLiveFile(app, { from: "file" }));
  return liveFile.id;
}

/**
 * A stored app as read: one installed before alto.network lost "none" may hold it, which lists no host; one installed
 * before AUI-964 holds the URL or file name it came from, which is its DID where it follows a feed (asDidSource).
 */
const stored = (app: InstalledApp): InstalledApp => {
  const network = (app.network as unknown) === "none" ? [] : app.network;
  const source = asDidSource(app);
  return network === app.network && source === app.source ? app : { ...app, network, source };
};

/** Every app, as stored() reads it: the one read path. In `apps` when given (a store of a transaction already open). */
async function readApps(apps?: IDBObjectStore): Promise<InstalledApp[]> {
  return ((await req((apps ?? (await store("readonly"))).getAll())) as InstalledApp[]).map(stored);
}

/** The app here with this bundle id (its DID), from a fresh read: install decides replace or add by it, never by a memo. */
export async function appWithBundleId(bundleId: string): Promise<InstalledApp | undefined> {
  return (await readApps()).find((a) => a.bundleId === bundleId);
}

/**
 * The app here with this DID, for an install that goes over it (installBundle, hosted.ts saveHosted, remote-apps.ts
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

const appsMemo = tabMemo("apps", async (): Promise<AppSummary[]> => {
  const tx = await transaction([APPS, META], "readonly");
  const [all, ...kept] = await Promise.all([readApps(tx.objectStore(APPS)), ...[ORDER_KEY, DOCK_KEY].map((key) => req(tx.objectStore(META).get(key)))]);
  return sortApps(all.map(summarize), kept.flatMap((keys) => (Array.isArray(keys) ? (keys as string[]) : [])));
});

const invalidateAppsCache = appsMemo.invalidate;
/** A list read before an app came or went is read again (home-sync.ts). */
export const invalidateApps = appsMemo.invalidate;

/** After an app is installed or removed: every shell tab's list reads afresh and onAppsChanged runs. */
export const notifyAppsChanged = appsMemo.notify;

/** Calls `fn` whenever an app is installed or removed, in any shell tab. */
export const onAppsChanged = appsMemo.onChange;

/** Installed app summaries in home-screen order, memoized in memory until an app record changes in any tab. */
export const listApps = appsMemo.get;

/**
 * Orders apps by the saved home screen order, its grid and then its dock, each by the key Home has it under (slotKeys).
 * Apps missing from it, such as new installs, go at the end by install time.
 */
function sortApps<T extends Pick<AppSummary, "id" | "bundleId" | "addedAt">>(
  apps: T[],
  order: string[],
): T[] {
  const rank = new Map(order.map((key, i) => [key, i]));
  const slots = slotKeys(apps);
  const rankOf = (a: T) => rank.get(slots.get(a.id) ?? a.id) ?? Infinity;
  return [...apps].sort((a, b) => {
    const ra = rankOf(a);
    const rb = rankOf(b);
    return ra === rb ? a.addedAt - b.addedAt : ra - rb;
  });
}

const ORDER_KEY = "home-order";

const DOCK_KEY = "home-dock";
/** Named for Draw, the one app a Home started with at first: `true` there, from then, is Draw removed. */
const NO_STARTER_KEY = "home-no-draw";
const HIDDEN_KEY = "home-hidden";
const AWAY_KEY = "home-away";
const removedStarters = (kept: unknown): string[] => (kept === true ? [DRAW_ENTRY.id] : Array.isArray(kept) ? (kept as string[]) : []);
/**
 * The icons off Home, by their keys. Until Dec 19, 2026 a starter that was removed was kept apart (NO_STARTER_KEY), and
 * gone for good: it is off Home as any other now, and the next change here keeps it with them.
 */
const hiddenKeys = (hidden: unknown, noStarter: unknown): string[] => [
  ...new Set([...(Array.isArray(hidden) ? (hidden as string[]) : []), ...removedStarters(noStarter).map((id) => STARTER + id)]),
];

/**
 * Home's saved layout: the ids of its icons (an app's id, or one of the shell's own: pages/Dashboard.tsx SHELL_KEYS,
 * such as "store" or "browse") in the grid's order, and the ones in the dock in its order. Home had
 * the dock until Dec 25, 2026: one saved there stands after the grid's (pages/Dashboard.tsx placed), until the person
 * moves an icon.
 */
export interface SavedHome {
  order: string[];
  dock?: string[];
  /**
   * The icons the person took off Home, by their keys: hidden (Hide from Home, which the library undoes), or removed:
   * an app Home has an icon for by itself (lib/public-apps.ts standInKeys), or the store's own, which Home's
   * menu puts back. Ask Alto's is "chat". No update, catalog or sign-in takes one out again: only the person does.
   */
  hidden?: string[];
  /** The apps on the person's Home that aren't here, by their icons' keys (home-sync.ts): the first open adds each. `off`: hidden, so only the library (pages/Library.tsx) has it. */
  away?: { key: string; off: boolean; app: HomeApp }[];
}

export async function getHomeLayout(): Promise<SavedHome> {
  const meta = (await transaction(META, "readonly")).objectStore(META);
  return homeIn(meta);
}
async function homeIn(meta: IDBObjectStore): Promise<SavedHome> {
  const [order, dock, noStarter, hidden, away] = await Promise.all([ORDER_KEY, DOCK_KEY, NO_STARTER_KEY, HIDDEN_KEY, AWAY_KEY].map((key) => req(meta.get(key))));
  const off = hiddenKeys(hidden, noStarter);
  return {
    order: Array.isArray(order) ? (order as string[]) : [],
    ...(Array.isArray(dock) ? { dock: dock as string[] } : {}),
    ...(off.length ? { hidden: off } : {}),
    ...(Array.isArray(away) && away.length ? { away: away as SavedHome["away"] } : {}),
  };
}

/** This browser's Home, for home-sync.ts to read and write in one transaction, so no change made meanwhile is lost. */
export async function readHome(tx: IDBTransaction): Promise<SavedHome & { pins: HomePin[] }> {
  const meta = tx.objectStore(META);
  const [home, pins] = await Promise.all([homeIn(meta), req(meta.get(PINS_KEY))]);
  return { ...home, pins: pinsOf(pins) };
}
export function writeHome(tx: IDBTransaction, home: SavedHome & { pins: HomePin[] }): void {
  const meta = tx.objectStore(META);
  meta.put(home.order, ORDER_KEY);
  if (home.dock) meta.put(home.dock, DOCK_KEY);
  else meta.delete(DOCK_KEY);
  meta.put(home.hidden ?? [], HIDDEN_KEY);
  meta.delete(NO_STARTER_KEY);
  meta.put(home.pins, PINS_KEY);
  if (home.away?.length) meta.put(home.away, AWAY_KEY);
  else meta.delete(AWAY_KEY);
}

/** The keys of the icons Home would have for an app that isn't here: its own (public-apps.ts), and the one the person's other devices put there (home-sync.ts). */
const standInsOf = (app: Parameters<typeof movedFromOf>[0]): string[] => [...standInKeys(app.bundleId), appIcon(app.bundleId, movedFromOf(app))];

async function putHidden(meta: IDBObjectStore, keys: string[], hidden: boolean): Promise<void> {
  if (!keys.length) return;
  const others = hiddenKeys(await req(meta.get(HIDDEN_KEY)), await req(meta.get(NO_STARTER_KEY))).filter((k) => !keys.includes(k));
  meta.put(hidden ? [...others, ...keys] : others, HIDDEN_KEY);
  meta.delete(NO_STARTER_KEY);
}

/** Takes icons off Home, by their keys, or puts them back on it: an app here then under every key that stands for it. */
export async function setHomeHidden(keys: string[], hidden: boolean): Promise<void> {
  if (!hidden) {
    const names = (await listApps()).map((a) => [a.id, ...standInsOf(a)]);
    keys = [...new Set([...keys, ...names.filter((of) => of.some((key) => keys.includes(key))).flat()])];
  }
  const tx = await transaction(META, "readwrite");
  await putHidden(tx.objectStore(META), keys, hidden);
  await done(tx);
  notifyAppsChanged();
}

/** Saves Home's layout after a drag there. */
export async function setHomeLayout(layout: { order: string[]; dock: string[] }): Promise<void> {
  const tx = await transaction(META, "readwrite");
  tx.objectStore(META).put([...layout.order], ORDER_KEY);
  tx.objectStore(META).put([...layout.dock], DOCK_KEY);
  await done(tx);
  notifyAppsChanged();
}

/**
 * A file or a folder on Home (Browse's Add to Home, files-app.ts): an icon among the apps', which a drag moves and the
 * dock takes as any other. It names what it stands for and never holds it: a file gone from its host opens nothing.
 */
export interface HomePin {
  /** Its icon's key on Home (pinKey). */
  key: string;
  kind: "file" | "folder";
  /** A file: its key among the person's files (files.ts HomeFile), or its live file's id here. A folder: its id on `host`. */
  id: string;
  /** A folder's host. */
  host?: string;
  /** Its name when it was put here, and a folder's look (alto-ui/folder): shown until its host says. */
  name: string;
  look?: FolderLook;
  /** A file's app, by its DID. */
  app?: string;
  /**
   * How Home shows it: as an icon (when absent), or as a widget of this size, which is the file itself, live, or what a
   * folder holds: small (two of Home's cells by two), medium (four by two) or large (four by four).
   */
  view?: "small" | "medium" | "large";
}

const PINS_KEY = "home-pins";
const WELCOMED_KEY = "home-welcomed";
/** What the key of a file's or a folder's icon on Home begins with. */
export const PIN = "pin:";
export const pinKey = (pin: Pick<HomePin, "kind" | "id" | "host">) => (pin.kind === "file" ? `${PIN}file:${pin.id}` : `${PIN}folder:${pin.host}:${pin.id}`);
/**
 * The Welcome board a signed-out Home starts with (welcomeHome): a Canvas file on this device under this id, which
 * Canvas draws the first time it opens (apps/canvas/src/welcome.ts names the same id). No file is made until then.
 */
export const WELCOME_FILE = "welcome";

const pinsOf = (kept: unknown): HomePin[] => (Array.isArray(kept) ? (kept as HomePin[]) : []);

export async function getHomePins(): Promise<HomePin[]> {
  return pinsOf(await req((await transaction(META, "readonly")).objectStore(META).get(PINS_KEY)));
}

/** Puts a file or a folder on Home, at the end of its icons. False when it is there already: then it is only back on Home, if it was taken off. */
export async function addHomePin(pin: Omit<HomePin, "key">): Promise<boolean> {
  const key = pinKey(pin);
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  const pins = pinsOf(await req(meta.get(PINS_KEY)));
  const hidden = await req(meta.get(HIDDEN_KEY));
  const there = pins.some((p) => p.key === key);
  if (!there) meta.put([...pins, { ...pin, key }], PINS_KEY);
  if (Array.isArray(hidden) && hidden.includes(key)) meta.put((hidden as string[]).filter((k) => k !== key), HIDDEN_KEY);
  await done(tx);
  notifyAppsChanged();
  return !there || (Array.isArray(hidden) && hidden.includes(key));
}

/** Changes the pins Home keeps: `change` answers the new list. */
async function changePins(change: (pins: HomePin[]) => HomePin[]): Promise<void> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  meta.put(change(pinsOf(await req(meta.get(PINS_KEY)))), PINS_KEY);
  await done(tx);
  notifyAppsChanged();
}

/** Takes files and folders off Home, by their icons' keys. What they stand for stays where it is. */
export const removeHomePins = (keys: string[]) => changePins((pins) => pins.filter((p) => !keys.includes(p.key)));

const FAVORITES_KEY = "browse-favorites";
const favoritesOf = (kept: unknown): string[] => (Array.isArray(kept) ? (kept as string[]) : []);

/** Browse's Favorites, in the order they were added, each by the id Browse gives it: "file:" and a file's key, "folder:", its host and its id, or an app's. Kept on this device alone. */
export async function getFavorites(): Promise<string[]> {
  return favoritesOf(await req((await transaction(META, "readonly")).objectStore(META).get(FAVORITES_KEY)));
}

/** Takes `ids` out of Favorites, and puts `add` at their end. */
export async function changeFavorites(ids: string[], add?: string): Promise<void> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  const others = favoritesOf(await req(meta.get(FAVORITES_KEY))).filter((id) => !ids.includes(id));
  meta.put(add ? [...others, add] : others, FAVORITES_KEY);
  await done(tx);
}

/** How Home shows one: as an icon (no `view`), or as a widget of a size. */
export const setHomePinView = (key: string, view: HomePin["view"]) =>
  changePins((pins) => pins.map((p) => (p.key === key ? { ...p, view } : p)));

/**
 * A signed-out Home starts with Welcome, first among its icons and shown as a medium widget, so the board that says
 * what Alto is can be read on Home itself: once per browser, so one taken off Home stays off, and one made an icon
 * stays an icon. `app`: Canvas's DID, whose file it is.
 */
export async function welcomeHome(app: string): Promise<void> {
  const tx = await transaction(META, "readwrite");
  const meta = tx.objectStore(META);
  if (await req(meta.get(WELCOMED_KEY))) return;
  const pin: HomePin = { key: pinKey({ kind: "file", id: WELCOME_FILE }), kind: "file", id: WELCOME_FILE, name: "Welcome", app, view: "medium" };
  const order = await req(meta.get(ORDER_KEY));
  meta.put([...pinsOf(await req(meta.get(PINS_KEY))).filter((p) => p.key !== pin.key), pin], PINS_KEY);
  meta.put([pin.key, ...(Array.isArray(order) ? (order as string[]).filter((k) => k !== pin.key) : [])], ORDER_KEY);
  meta.put(true, WELCOMED_KEY);
  await done(tx);
  notifyAppsChanged();
}

export async function getApp(id: string): Promise<InstalledApp | undefined> {
  const app = (await req((await store("readonly")).get(id))) as InstalledApp | undefined;
  return app && stored(app);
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

/** Whether the record `app` (none: gone) is still the install `asked` names. */
export const sameInstall = (app: Pick<InstalledApp, "install"> | undefined, asked: Pick<InstalledApp, "install">) => !!app && app.install === asked.install;
/** What a removal stops with when the app was installed again since. */
export const replaced = (name: string) => Object.assign(new Error(`${name} was installed again after you asked to remove it, so it was kept.`), { code: "replaced" });

/** What an app record keeps of its build's manifest: every install and update writes these together. */
export function manifestFields(m: ManifestInfo): Pick<
  InstalledApp,
  "version" | "build" | "updateUrl" | "channels" | "heritage" | "home" | "multiple" | "extension" | "startPage" | "placement" | "permissions" | "apis" | "network" | "embeddable" | "embeddableFiles" | "movesIn" | "connections" | "roles"
> {
  return {
    version: m.version,
    build: m.build,
    updateUrl: m.update,
    channels: m.channels,
    heritage: m.heritage,
    home: m.home,
    multiple: m.multiple,
    extension: m.extension,
    startPage: m.startPage,
    placement: m.placement,
    permissions: m.permissions,
    apis: m.apis,
    network: m.network,
    embeddable: m.embeddable,
    embeddableFiles: m.embeddableFiles,
    movesIn: m.movesIn,
    connections: m.connections,
    roles: m.roles,
  };
}

/**
 * App info's "Pin to this key" and "Follow <domain>" (src/lib/app-source.ts): pinned, the app's source names the key
 * that signed the build its origin verified, and this shell moves it only to builds that key signed; unpinned, its
 * source is its DID again. Nothing else about the app changes, and its copy is never told.
 */
export async function setPinned(id: string, pinned: boolean): Promise<void> {
  const s = await store("readwrite");
  const raw = (await req(s.get(id))) as InstalledApp | undefined;
  const app = raw && stored(raw);
  if (!app) return;
  const pin = pinOf(app.source);
  const key = pinned && !pin ? pinnableKey(app) : undefined;
  const source = key ? pinnedSource(key, app.bundleId) : !pinned && pin ? { kind: "did" as const, value: pin.follows } : undefined;
  if (!source) return;
  // A build queued or offered before goes: the next check finds what this source takes.
  await committed(s.put({ ...app, source, pendingBundle: undefined, updates: app.updates && { ...app.updates, pending: undefined, available: undefined, lastError: undefined } }));
  notifyAppsChanged();
}

/** Merges fields into a stored app, leaving the bundle as it is. */
export async function updateApp(
  id: string,
  patch: Partial<
    Pick<
      InstalledApp,
      | "icon"
      | "hash"
      | "sandbox"
      | "problem"
      | "version"
      | "build"
      | "updateUrl"
      | "channels"
      | "pendingBundle"
      | "trust"
      | "runsOn"
      | "moving"
      | "movedFrom"
      | "fromLink"
      | "brought"
      | "publishedAs"
      | "publishing"
    >
  > & { updates?: Partial<UpdateState> },
  { notify = false, when }: { notify?: boolean; when?: (app: InstalledApp) => boolean } = {},
): Promise<void> {
  const s = await store("readwrite");
  const app = (await req(s.get(id))) as InstalledApp | undefined;
  if (!app || (when && !when(app))) return;
  const { updates, ...rest } = patch;
  const next: InstalledApp = { ...app, ...rest };
  // Update state merges one level deep, in the same transaction.
  if (updates) next.updates = { ...app.updates, ...updates };
  await committed(s.put(next));
  invalidateAppsCache();
  if (notify) notifyAppsChanged();
}

/**
 * The keys that go with the app: the ones this device signed it with (an unsigned install's), and those a move here made
 * or left (device-moves.ts), unless a dev app still holds one as its release key: that dev app's next promotion is the
 * same app.
 */
export async function keysOf(app: Pick<InstalledApp, "signedHere" | "moving" | "movedFrom" | "formerOrigins" | "bundleId">): Promise<string[]> {
  const keys = [...new Set([app.signedHere, app.moving?.to, ...movedFromOf(app)])].filter((k) => k?.startsWith("did:key:")) as string[];
  if (!keys.length) return keys;
  const releases = new Set((await listDevApps()).map((d) => d.releaseKey));
  return keys.filter((k) => !releases.has(k));
}

/**
 * Deletes what this device's database holds of the app, once its data is erased: its files' rows, the note of removed
 * files that only the app would have read, its record, and last its `keys` (keysOf, read before the erase). The icons
 * that would stand for it on Home now that it isn't here (standInKeys) go too, so it stays removed. A lost key
 * can't be made again, so it is all one transaction, which first reads that the record is still the install `asked`
 * names: another there by now stays whole (replaced), and a write that fails leaves everything, to remove again.
 */
export async function removeApp(id: string, asked: Pick<InstalledApp, "install">, keys: string[]): Promise<void> {
  const tx = await transaction([APPS, KEYS, LIVE_FILES, META], "readwrite");
  const deleted = done(tx);
  const [app, files] = await Promise.all([req(tx.objectStore(APPS).get(id)) as Promise<InstalledApp | undefined>, req(tx.objectStore(LIVE_FILES).getAll()) as Promise<LiveFile[]>]);
  const other = app && !sameInstall(app, asked);
  if (!other) {
    for (const f of files) if (f.app === id) tx.objectStore(LIVE_FILES).delete(f.id);
    tx.objectStore(META).delete(REMOVED_PREFIX + id);
    // Another copy of it here, under its other DID, goes on being it.
    const twin = app && (await readApps(tx.objectStore(APPS))).some((a) => a.id !== id && standInsOf(a).at(-1) === standInsOf(app).at(-1));
    if (app && !twin) await putHidden(tx.objectStore(META), standInsOf(app), true);
    tx.objectStore(APPS).delete(id);
    for (const key of keys) tx.objectStore(KEYS).delete(key);
  }
  await deleted;
  if (other) throw replaced(app.name);
  notifyAppsChanged();
}

export async function fetchBundle(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  return res.arrayBuffer();
}
