import { sha256Hex } from "./swbn/digest";
import { readBundleMeta } from "./bundle-meta";
import { APPS, committed, db, done, META, req, store } from "./db";
import { listDevApps } from "./dev-store";
import { createSigningKey, deleteKey, hasKey, signBuild } from "./signing";
import { labelForId, parseDid, type Trust } from "./swbn/identity";
import { isSigned, isSwbn, isWebBundle, parseSignedBundle } from "./swbn/integrity";
import { manifestDid, type Api, type Heritage, type ConnectionsInfo, type FramePermission, type ManifestInfo } from "./swbn/manifest";
import { releaseLabel } from "./swbn/release";
import { verifyBundle, type VerifiedBundle } from "./swbn/verify";
import type { UpdateEntry, UpdateMode } from "./swbn/updates";
import { createLiveFile, liveFilesOf } from "./live-files";
import { tabMemo } from "./tab-memo";
import { appBytes, appManifest, installFrom, type StoredRanges } from "./hosted";
import { asDidSource, didSource, keepPin, pinnableKey, pinnedSource, pinOf, pinRefuses } from "./app-source";
import type { RoleName } from "./roles";

/** An installed app, kept in the dashboard's IndexedDB. */
export interface InstalledApp {
  id: string;
  /**
   * labelForId of its DID (labelForUrl of its URL for an app from a URL). No app runs on it since AUI-856 (that is
   * runsOn, labelIn the parent's origin): it seeds the icon's colour, names it in error reports, and is runsOn()'s
   * fallback for an app not placed yet.
   */
  key: string;
  /** The app's DID, the signed bundle's webBundleId. */
  bundleId: string;
  /** The did:key of the key in this device's key store that signs it. */
  signedHere?: string;
  /**
   * did:key apps: "created" here (dev apps, appos push) or "imported" as an
   * unsigned .wbn that this device signed. Missing on older installs.
   */
  provenance?: Provenance;
  name: string;
  /** Icon as a data: URL, from the bundle. Missing means use a monogram. */
  icon?: string;
  /** Where the app came from. Missing on apps installed before it existed. */
  source?: AppSource;
  size: number;
  addedAt: number;
  /** The signed bundle (.swbn). */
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
  /** The signed manifest's alto.apis: the appOS APIs it may use. Undefined for a manifest from before it: all of them. */
  apis?: Api[];
  /** The signed manifest's alto.network: what its backend may fetch, shown in App info (workers/cloud/egress.ts). */
  network?: "public" | string[];
  /** The signed manifest's alto.embeddable: its pages other apps may show inside theirs (src/lib/embeds.ts). */
  embeddable?: string[];
  /** The signed manifest's alto.embeddableFiles: other apps may show its files inside theirs, read-only (src/lib/embed-file.ts). */
  embeddableFiles?: true;
  /** The signed manifest's alto.movesIn: this build moves in what its frame kept for a device file (src/lib/moves-in.ts). */
  movesIn?: true;
  /** The signed manifest's alto.connections: what the app uses through appOS (apps/examples/gallery/docs/01-spec/10-connections.md). */
  connections?: ConnectionsInfo;
  /** The signed manifest's alto.roles: the OS roles it can fill, which Settings offers it for (src/lib/roles.ts). */
  roles?: RoleName[];
  /** The signed manifest's alto.multiple: the picker picks several files, saved as a workspace (src/lib/picker.ts). */
  multiple?: true;
  /** The signed manifest's alto.extension: shown after its files' names, never part of them. */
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
  /** A whole update or just its startup ranges. Blobs keep listApps from copying the ranges on every read. */
  pendingBundle?: ArrayBuffer | StoredRanges;
  /**
   * An app from a URL (src/lib/remote.ts): `bundleId` is the URL, `bundle`
   * is empty, and the sandbox serves the URL's server. No signature, no
   * updates (it is always what the server serves), no cloud backend.
   */
  remote?: { url: string; start: string };
  /**
   * An app its host serves (src/lib/hosted.ts): a signed bundle read from this URL (one streamed GET when cold, by range
   * for the gaps) and checked against its signed file list (src/lib/swbn/range.ts). `bundle` is empty: the code stays
   * on its host, and the sandbox caches each file it checks, so the app opens offline once it has run. Its identity is
   * the DID that signed it, as for any bundle, and its backend, LiveWorkers and updates work as for an installed app.
   */
  bundleUrl?: string;
  /** An app its host serves: SHA-512 of its inner .wbn (its signed file list's), what hosts and share links call its hash. */
  bundleHash?: string;
  /**
   * An app its host serves, from an "Open by URL" of a .swbn: a new version is whatever the URL serves next, so each
   * launch reads its head again. Otherwise the URL is pinned to `bundleHash` and updates come from the app's feed.
   */
  followsUrl?: true;
  /** An app its host serves: its signed manifest as read when it was opened (there are no bytes here to read it from). */
  manifest?: ManifestInfo;
  /**
   * The label of the origin the app runs on in this appOS: labelInSalted(bundleId, appOS's origin, this install's salt),
   * or labelIn(bundleId, appOS's origin) for an app that doesn't salt (src/lib/origins.ts). Missing or any other: an old
   * label, which bootTarget places anew before the app boots.
   */
  runsOn?: string;
  /**
   * What its sandbox origin checks its keys against, kept here (swbn/identity.ts Trust): the identity the sandbox last
   * verified, with the DID's keys and when its DID was last read. Sent with every boot (sandboxTrust); the boot page
   * answers with the next. It outlives the origin's data. (Which builds may run there, the origin keeps itself.)
   */
  trust?: Trust;
  /**
   * A committed move of the app to another DID this device is carrying out (src/lib/did-moves.ts), and why its last try
   * failed. Until it finishes the app stays on `from`.
   */
  moving?: { from: string; to: string; proof?: string; error?: string };
  /** The DID the app moved from (src/lib/did-moves.ts): its copy there keeps the app's old data until the app is removed. */
  movedFrom?: string;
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

/** What appOS knows about an app's updates. */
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
  /** An offered build. A startup set too large for the sandbox handoff needs an explicit install. */
  available?: UpdateEntry & { oversized?: boolean };
  /** A verified update. Hosted builds also keep their URL for the files outside pendingBundle. */
  pending?: { version: string; build?: number; hash: string; src?: string };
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
 * only its name), an `appos push` slot, a promoted dev app's name, or "Fork of <name>" for a fork made here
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

/** A build made on this machine: an `appos push` or `appos dev` slot, or a Dev page app. Its tab says "dev". */
export function isDevBuild(app: Pick<InstalledApp, "source">): boolean {
  return app.source?.kind === "push" || app.source?.kind === "dev";
}

type Provenance = "created" | "imported";

/** Pushes, dev apps and forks are made here; files and URLs come from elsewhere. */
function madeHere(source: AppSource | undefined): boolean {
  return source?.kind === "push" || source?.kind === "dev" || source?.kind === "fork";
}

function provenanceFor(source: AppSource | undefined): Provenance {
  return madeHere(source) ? "created" : "imported";
}

/** A file name for an app's bundle: "<name>-<version>.wbn", or .swbn for one signed so (`bytes`, when known). */
export function appFileName(app: Pick<AppSummary, "name" | "version">, bytes?: ArrayBuffer): string {
  const slug = app.name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "app";
  return `${slug}-${app.version ?? "0"}.${bytes && isSwbn(new Uint8Array(bytes)) ? "swbn" : "wbn"}`;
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
  a.download = appFileName(app, bytes);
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
  const did = parseSignedBundle(bytes).webBundleId;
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
    if (!isWebBundle(bytes)) throw new Error("Not an app bundle (.swbn or .wbn).");
    // An unsigned bundle names a key this device holds only as the update of that key's app (reuseKey): anyone can
    // write any alto.did, and signed here it would run as that app, with its data and grants (AUI-888).
    const declared = manifestDid(bytes);
    if (declared && declared !== reuseKey) {
      throw new Error(
        `This app's manifest says it is ${declared} (alto.did). Install the .swbn its publisher signed, or remove alto.did to install it as your own app.`,
      );
    }
    // Each bundle signed here is the next build of its key (signBuild), as `appos dev` does.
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

function summarize(app: InstalledApp): AppSummary {
  const { bundle: _, pendingBundle: __, ...summary } = app;
  const description = appManifest(app).description;
  return description ? { ...summary, description } : summary;
}

/**
 * Brings an app's code in. A signed bundle whose id is already here updates
 * that app instead, so its origin and data stay.
 * It makes no file: opening the app does (src/lib/files.ts).
 */
export async function installBundle(bytes: ArrayBuffer, source: AppSource): Promise<AppSummary> {
  const input = new Uint8Array(bytes);
  if (isSigned(input)) {
    const id = parseSignedBundle(input).webBundleId;
    const existing = await appWithBundleId(id);
    if (existing) {
      return replaceBundle(existing.id, bytes, source);
    }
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
    // A file this device signed stays a file: dropping it again updates it (installOrUpdate).
    source: ready.signedHere ? source : didSource(source, ready.bundleId, ready.manifest.update),
    size: ready.bundle.byteLength,
    addedAt: Date.now(),
    bundle: ready.bundle,
    hash: await sha256Hex(ready.bundle),
    ...manifestFields(ready.manifest),
  };
  Object.assign(app, await (await import("./origins")).newPlacement(app));
  // Another install of this DID got here first (a second open, another tab): this build updates that app instead.
  const same = await addApp(app);
  if (same) return replaceBundle(same.id, bytes, source);
  return summarize(app);
}

/**
 * Adds a new app's record, unless one with its DID got here since the caller looked (another tab, a second open of
 * the same app): checked and written in one transaction, so a DID is one app here. Returns that app, else undefined.
 */
export async function addApp(app: InstalledApp): Promise<InstalledApp | undefined> {
  const s = await store("readwrite");
  const same = (await readApps(s)).find((a) => a.bundleId === app.bundleId);
  if (same) return same;
  await committed(s.put(app));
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
 */
export async function replaceBundle(
  id: string,
  bytes: ArrayBuffer,
  source?: AppSource,
  staged?: VerifiedBundle,
): Promise<AppSummary> {
  const existing = await getApp(id);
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
  const ready = await prepare(input, existing.signedHere, staged);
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
  const s = await store("readwrite");
  const current = (await req(s.get(id))) as InstalledApp | undefined;
  if (!current) throw new Error(`${existing.name} was removed while its new build was going in.`);
  if (current.hash !== existing.hash) throw new Error(`${existing.name} got another build while this one was going in; it keeps that one.`);
  const app = { ...of(current), ...placement };
  await committed(s.put(app));
  notifyAppsChanged();
  return summarize(app);
}

/**
 * Installs a bundle, or updates the app with the same id, else the one from
 * the same source (same `appos push` slot). Returns whether it updated.
 */
export async function installOrUpdate(
  bundle: ArrayBuffer,
  source: AppSource,
): Promise<{ app: AppSummary; updated: boolean }> {
  const apps = await readApps();
  const bytes = new Uint8Array(bundle);
  const id = isSigned(bytes) ? parseSignedBundle(bytes).webBundleId : undefined;
  const match =
    (id && apps.find((a) => a.bundleId === id)) ||
    apps.find(
      (a) =>
        a.source?.kind === source.kind &&
        a.source.value === source.value,
    );
  if (match) return { app: await replaceBundle(match.id, bundle, source), updated: true };
  return { app: await installBundle(bundle, source), updated: false };
}

/**
 * Adds the app whose bundle is at a URL (the App Store, install links, an agent's install). Its host serves it: read by
 * range, nothing downloaded (src/lib/hosted.ts). Downloaded and installed whole only from a URL its sandbox can't read
 * (servedFrom).
 */
export async function installFromUrl(url: string): Promise<AppSummary> {
  return installFrom(new URL(url, location.href).href);
}

/** Installs a dropped or picked .swbn or .wbn file. */
export async function installFromFile(file: File): Promise<AppSummary> {
  if (!/\.s?wbn$/i.test(file.name)) {
    throw new Error("Only app bundles (.swbn or .wbn) can be installed.");
  }
  return installBundle(await file.arrayBuffer(), { kind: "file", value: file.name });
}

/**
 * Opens an app file (a .swbn or .wbn opened with appOS): no install step.
 * Its code is cached, and the app's most recent live file opens, or a new one
 * in Recent. Returns the live file's id.
 */
export async function openFile(file: File): Promise<string> {
  if (!/\.s?wbn$/i.test(file.name)) throw new Error("Only app bundles (.swbn or .wbn) can be opened.");
  const app = await installBundle(await file.arrayBuffer(), { kind: "file", value: file.name });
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

const appsMemo = tabMemo("apps", async (): Promise<AppSummary[]> => {
  const tx = (await db()).transaction([APPS, META], "readonly");
  const [all, order] = await Promise.all([readApps(tx.objectStore(APPS)), req(tx.objectStore(META).get(ORDER_KEY))]);
  return sortApps(all.map(summarize), Array.isArray(order) ? (order as string[]) : []);
});

const invalidateAppsCache = appsMemo.invalidate;

/** After an app is installed or removed: every shell tab's list reads afresh and onAppsChanged runs. */
export const notifyAppsChanged = appsMemo.notify;

/** Calls `fn` whenever an app is installed or removed, in any shell tab. */
export const onAppsChanged = appsMemo.onChange;

/** Installed app summaries in home-screen order, memoized in memory until an app record changes in any tab. */
export const listApps = appsMemo.get;

/**
 * Orders apps by the saved home screen order. Apps missing from it, such as
 * new installs, go at the end by install time.
 */
function sortApps<T extends Pick<AppSummary, "id" | "addedAt">>(
  apps: T[],
  order: string[],
): T[] {
  const rank = new Map(order.map((id, i) => [id, i]));
  return [...apps].sort((a, b) => {
    const ra = rank.get(a.id) ?? Infinity;
    const rb = rank.get(b.id) ?? Infinity;
    return ra === rb ? a.addedAt - b.addedAt : ra - rb;
  });
}

const ORDER_KEY = "home-order";

const DOCK_KEY = "home-dock";
const POSITIONS_KEY = "home-positions";
const NO_DRAW_KEY = "home-no-draw";

/** Icons placed on empty ground, as fractions of the space each can move across and down. */
export type HomePositions = Map<string, { x: number; y: number }>;

/**
 * Home's saved layout: the ids of its icons (an app's id, or one of the shell's own: "files", "store", "developer",
 * "trash") in the grid's order, and the ones in the dock in its order. `dock` is missing until the person has moved
 * an icon: Home then puts its own there.
 */
export interface SavedHome {
  order: string[];
  positions?: HomePositions;
  dock?: string[];
  /** The person removed the Draw that an empty Home starts with. */
  noDraw?: boolean;
}

export async function getHomeLayout(): Promise<SavedHome> {
  const meta = (await db()).transaction(META, "readonly").objectStore(META);
  const [order, dock, noDraw, positions] = await Promise.all([
    req(meta.get(ORDER_KEY)),
    req(meta.get(DOCK_KEY)),
    req(meta.get(NO_DRAW_KEY)),
    req(meta.get(POSITIONS_KEY)),
  ]);
  return {
    order: Array.isArray(order) ? order : [],
    dock: Array.isArray(dock) ? dock : undefined,
    positions: positions instanceof Map ? positions : undefined,
    noDraw: Boolean(noDraw),
  };
}

/** Removes the Draw that an empty Home starts with, for good. */
export async function removeHomeDraw(): Promise<void> {
  await committed((await store("readwrite", META)).put(true, NO_DRAW_KEY));
  notifyAppsChanged();
}

/** Saves Home's layout after a drag there. */
export async function setHomeLayout(layout: { order: string[]; dock: string[]; positions: HomePositions }): Promise<void> {
  const tx = (await db()).transaction(META, "readwrite");
  tx.objectStore(META).put([...layout.order], ORDER_KEY);
  tx.objectStore(META).put([...layout.dock], DOCK_KEY);
  tx.objectStore(META).put(layout.positions, POSITIONS_KEY);
  await done(tx);
  notifyAppsChanged();
}

export async function getApp(id: string): Promise<InstalledApp | undefined> {
  const app = (await req((await store("readonly")).get(id))) as InstalledApp | undefined;
  return app && stored(app);
}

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
  await req(s.put({ ...app, source, pendingBundle: undefined, updates: app.updates && { ...app.updates, pending: undefined, available: undefined, lastError: undefined } }));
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
  await req(s.put(next));
  invalidateAppsCache();
  if (notify) notifyAppsChanged();
}

/**
 * Removes the app's record. A key this device signed it with goes too (an unsigned install's), unless a dev app
 * still holds it as its release key: that dev app's next promotion is the same app. Everything that can fail (reading
 * the dev apps, deleting the key) comes before the record goes, so a failure leaves the app there to remove again.
 */
export async function removeApp(id: string): Promise<void> {
  const app = (await req((await store("readonly")).get(id))) as InstalledApp | undefined;
  const key = app?.signedHere;
  if (key && !(await listDevApps()).some((d) => d.releaseKey === key)) await deleteKey(key);
  await req((await store("readwrite")).delete(id));
  notifyAppsChanged();
}

export async function fetchBundle(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  return res.arrayBuffer();
}
