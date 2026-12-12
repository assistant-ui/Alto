import { readBundleMeta } from "./bundle-meta";
import { META, req, store } from "./db";
import { hasKey, signWithKey, signWithNewKey } from "./signing";
import { labelForId, parseDid, type Trust } from "./swbn/identity";
import { isSigned, isWebBundle, parseSignedBundle } from "./swbn/integrity";
import { manifestDid, type ConnectionsInfo, type FramePermission, type GithubInfo, type ManifestInfo } from "./swbn/manifest";
import { compareReleases, releaseLabel } from "./swbn/release";
import { verifyBundle, type VerifiedBundle } from "./swbn/verify";
import type { UpdateMode } from "./swbn/updates";
import { createLiveFile, liveFilesOf } from "./live-files";
import { hostedBy } from "./remote";
import type { OriginMove } from "./origins";
import { appBytes, installHosted, servedFrom } from "./hosted";

/** An installed app, kept in the dashboard's IndexedDB. */
export interface InstalledApp {
  id: string;
  /** The app's origin label, from its DID (see swbn/identity.ts). */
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
  /** The signed manifest's appos.build: what orders updates. */
  build?: number;
  /** The signed manifest's appos.update: where newer builds are listed (the "stable" channel). */
  updateUrl?: string;
  /** The signed manifest's appos.home: the app opens on its home file (src/lib/files.ts). */
  home?: true;
  /** The signed manifest's appos.permissions: what its frame is delegated (swbn/manifest.ts). */
  permissions?: FramePermission[];
  /** The signed manifest's appos.network: what its backend may fetch, shown in App info (workers/cloud/egress.ts). */
  network?: "none" | "public" | string[];
  /** The signed manifest's appos.embeddable: its pages other apps may show inside theirs (src/lib/embeds.ts). */
  embeddable?: string[];
  /** The signed manifest's appos.connections: what the app uses through appOS (01-spec/10-connections.md). */
  connections?: ConnectionsInfo;
  /** An app installed before appos.connections kept its GitHub declaration here; read both with connectionsOf. */
  github?: GithubInfo;
  /** The signed manifest's appos.multiple: the picker picks several files, saved as a workspace (src/lib/picker.ts). */
  multiple?: true;
  /** The signed manifest's appos.extension: shown after its files' names, never part of them. */
  extension?: string;
  /** The signed manifest's appos.placement: "server" when its files work best on an always-on host (the New dialog warns on a device). */
  placement?: "server";
  /** The signed manifest's appos.channels: more feeds by name, like beta. */
  channels?: Record<string, string>;
  /** OS updates for this app (src/lib/updates.ts). */
  updates?: UpdateState;
  /** A verified update waiting for the app to close (see updates.pending). */
  pendingBundle?: ArrayBuffer;
  /** When the app was last opened. */
  lastOpenedAt?: number;
  /**
   * An app from a URL (src/lib/remote.ts): `bundleId` is the URL, `bundle`
   * is empty, and the sandbox serves the URL's server. No signature, no
   * updates (it is always what the server serves), no cloud backend.
   */
  remote?: { url: string; start: string };
  /**
   * An app its host serves (src/lib/hosted.ts): a signed bundle read from this URL by range requests and checked
   * against its signed file list (src/lib/swbn/range.ts). `bundle` is empty: the code stays on its host, and the
   * sandbox caches each file it checks, so the app opens offline once it has run. Its identity is the DID that signed
   * it, as for any bundle, and its backend, LiveWorkers and updates work as for an installed app.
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
   * or labelIn(bundleId, appOS's origin) for an app that doesn't salt (src/lib/origins.ts). Missing or 52 characters: an
   * old label, from before AUI-856, which bootTarget places anew before the app boots.
   */
  runsOn?: string;
  /** How its move to `runsOn` went: moved, or why it couldn't (src/lib/origins.ts). */
  originMove?: OriginMove;
  /**
   * What its sandbox origin checks it against, kept here, where the app can't write it (swbn/identity.ts Trust): the
   * identity the sandbox last verified, with the keys pinned and when its DID was last read, and the highest release
   * that ran. Sent with every boot (sandboxTrust); the boot page answers with the next. It outlives the origin's data.
   */
  trust?: Trust;
}

/**
 * What the app's boot page checks it against (InstalledApp.trust). An app from before the shell kept one: no identity,
 * so the sandbox reads and checks the bundle as on a first install (its keys pinned anew), and its installed release
 * as the highest, so nothing older opens.
 */
export function sandboxTrust(app: Pick<InstalledApp, "trust" | "version" | "build">): Trust {
  return app.trust ?? { highest: { version: app.version ?? "0", ...(app.build !== undefined ? { build: app.build } : {}) } };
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
  /** Why the last check or update failed; the installed version stays. */
  lastError?: string;
  /**
   * The channel this device follows: a name from the manifest's
   * appos.channels. Missing (or "stable") is appos.update.
   */
  channel?: string;
  /** A feed URL typed in App info ("Custom feed URL…"); wins over `channel`. */
  customFeed?: string;
  /** A newer build found but not installed ("ask", or a manual check). */
  available?: { version: string; build?: number; src: string };
  /** A verified update, applied the next time the app opens. */
  pending?: { version: string; build?: number; hash: string };
  /** The last update that was applied. */
  updated?: { from?: string; fromBuild?: number; version: string; build?: number; at: number };
}

/** What the sandbox origin verified, as it reported it. */
export interface VerifiedSummary {
  id: string;
  method: "key" | "web" | "plc";
  keysChanged: boolean;
  sources: string[];
  offline: boolean;
  verifiedAt: number;
  signers: string[];
}

export interface SandboxState {
  origin: string;
  hash: string;
  primaryPath: string;
  identity?: VerifiedSummary;
  /** The build the origin serves, as the boot page checked it: a quick open asks for this one only (sandbox.ts). */
  bundleHash?: string;
}

/**
 * A dropped or picked file (browsers expose only its name), a URL, an
 * `appos push` slot, or a promoted dev app's name.
 */
export interface AppSource {
  kind: "file" | "url" | "push" | "dev";
  value: string;
}

export type AppSummary = Omit<InstalledApp, "bundle" | "pendingBundle">;

/** Text for where an app came from, falling back to its name. */
export function sourceLabel(app: Pick<InstalledApp, "name" | "source">): string {
  const source = app.source as AppSource | string | undefined;
  // Early builds stored the source as a bare string.
  if (typeof source === "string") return source || app.name;
  return source?.value || app.name;
}

export type Provenance = "created" | "imported";

/** Pushes and dev apps are made here; files and URLs come from elsewhere. */
function provenanceFor(source: AppSource | undefined): Provenance {
  return source?.kind === "push" || source?.kind === "dev" ? "created" : "imported";
}

export interface PublisherInfo {
  text: string;
  verified: boolean;
  /** Imported unsigned: signed on this device only so it can run. */
  unsigned?: boolean;
}

/**
 * Who an app is by: "by simonfarshid.com ✓" (did:web) or "by did:plc:… ✓"
 * once its sandbox verified the DID, "Made on this device" for did:key apps
 * whose key is here (or came from `appos push` here), else "Unverified
 * publisher".
 */
export function publisherLabel(
  app: Pick<AppSummary, "bundleId" | "signedHere" | "source" | "sandbox" | "provenance"> & { verifiedId?: string; remote?: unknown },
): PublisherInfo {
  if (app.remote) return { text: hostedBy(app.bundleId), verified: false };
  const did = parseDid(app.bundleId);
  if (did && did.method !== "key") {
    const verified = (app.verifiedId ?? app.sandbox?.identity?.id) === app.bundleId;
    const who = did.method === "web" ? did.host : did.id;
    return { text: `by ${who}${verified ? " ✓" : ""}`, verified };
  }
  const provenance =
    app.provenance ??
    // Older installs: a local key on a file or URL means it came in unsigned.
    (app.source?.kind === "push" || app.source?.kind === "dev"
      ? "created"
      : app.signedHere
        ? "imported"
        : undefined);
  if (provenance === "created") return { text: "Made on this device", verified: false };
  if (provenance === "imported") return { text: "Unsigned", verified: false, unsigned: true };
  return { text: "Unverified publisher", verified: false };
}

/** A file name for an app's .swbn: "<name>-<version>.swbn". */
export function appFileName(app: Pick<AppSummary, "name" | "version">): string {
  const slug = app.name.trim().replace(/[^\p{L}\p{N}._-]+/gu, "-").replace(/^-+|-+$/g, "") || "app";
  return `${slug}-${app.version ?? "0"}.swbn`;
}

/**
 * Saves the app's stored .swbn, unchanged: the bundle its origin verified.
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
 * or offered in a prompt: every signature valid, appos.did its DID, a release a sandbox runs, and a signer among the
 * keys its DID lists now (the did:key itself, or the did:web or did:plc document). The sandbox checks again, against
 * the keys it pinned, before it runs anything.
 */
export async function verifySigned(bytes: Uint8Array): Promise<VerifiedBundle> {
  const did = parseSignedBundle(bytes).webBundleId;
  if (!parseDid(did)) throw new Error(`"${did}" is not a supported DID (did:key, did:web or did:plc).`);
  const label = await labelForId(did);
  return verifyBundle(bytes, label);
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
    const declared = manifestDid(bytes);
    if (declared && !(declared.startsWith("did:key:") && (await hasKey(declared)))) {
      throw new Error(
        `This app's manifest says it is ${declared} (appos.did). Install the .swbn its publisher signed, or remove appos.did to install it as your own app.`,
      );
    }
    if (declared) reuseKey = declared;
    if (reuseKey) {
      bundle = await signWithKey(bytes, reuseKey);
      signedHere = reuseKey;
    } else {
      const made = await signWithNewKey(bytes);
      bundle = made.bundle;
      signedHere = made.did;
    }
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
  return summary;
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
    const existing = (await listApps()).find((a) => a.bundleId === id);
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
    source,
    size: ready.bundle.byteLength,
    addedAt: Date.now(),
    bundle: ready.bundle,
    hash: await sha256Hex(ready.bundle),
    version: ready.manifest.version,
    build: ready.manifest.build,
    updateUrl: ready.manifest.update,
    channels: ready.manifest.channels,
    home: ready.manifest.home,
    multiple: ready.manifest.multiple,
    extension: ready.manifest.extension,
    placement: ready.manifest.placement,
    permissions: ready.manifest.permissions,
    network: ready.manifest.network,
    embeddable: ready.manifest.embeddable,
    connections: ready.manifest.connections,
  };
  Object.assign(app, await (await import("./origins")).newPlacement(app));
  await req((await store("readwrite")).put(app));
  notifyAppsChanged();
  return summarize(app);
}

/**
 * Keeps an app on the feed it was following when a new build moves that
 * feed into appos.channels: an app installed from a feed that is now the
 * "dev" channel stays on "dev". Undefined when nothing changes.
 */
export function followChannel(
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
 * keeps its origin and data. Open copies of the app reload. A release of the
 * same DID older than the installed one is refused: its sandbox would refuse
 * to run it (no release older than ran here), so it would only break the app.
 * `verified`: verifySigned's answer for `bytes`, when the caller has it (prepare).
 */
export async function replaceBundle(
  id: string,
  bytes: ArrayBuffer,
  source?: AppSource,
  verified?: VerifiedBundle,
): Promise<AppSummary> {
  const existing = await getApp(id);
  if (!existing) throw new Error(`No installed app with id ${id}`);
  const input = new Uint8Array(bytes);
  if (!isSigned(input) && !existing.signedHere) {
    throw new Error(
      `${existing.name} is signed as ${existing.bundleId}; updates must be signed by its publisher.`,
    );
  }
  const ready = await prepare(input, existing.signedHere, verified);
  if (ready.bundleId === existing.bundleId && compareReleases(ready.manifest, existing) < 0) {
    throw new Error(
      `This is ${existing.name} ${releaseLabel(ready.manifest)}, older than ${releaseLabel(existing)}, which is installed. Downgrades are refused.`,
    );
  }
  const app: InstalledApp = {
    ...existing,
    // Another id is another app, on another origin (placed below).
    ...(ready.bundleId !== existing.bundleId ? { runsOn: undefined, originMove: undefined, trust: undefined } : {}),
    key: ready.label,
    bundleId: ready.bundleId,
    signedHere: ready.signedHere,
    provenance:
      existing.provenance ??
      (ready.signedNow ? provenanceFor(source ?? existing.source) : undefined),
    name: ready.meta.name ?? existing.name,
    icon: ready.meta.icon,
    source: source ?? existing.source,
    size: ready.bundle.byteLength,
    bundle: ready.bundle,
    hash: await sha256Hex(ready.bundle),
    sandbox: undefined,
    problem: undefined,
    version: ready.manifest.version,
    build: ready.manifest.build,
    updateUrl: ready.manifest.update,
    channels: ready.manifest.channels,
    home: ready.manifest.home,
    multiple: ready.manifest.multiple,
    extension: ready.manifest.extension,
    placement: ready.manifest.placement,
    permissions: ready.manifest.permissions,
    network: ready.manifest.network,
    embeddable: ready.manifest.embeddable,
    connections: ready.manifest.connections,
    github: undefined,
    // A re-push or a newer install supersedes what updates had found.
    updates: (existing.updates || followChannel(existing, ready.manifest)) && {
      ...existing.updates,
      ...followChannel(existing, ready.manifest),
      available: undefined,
      pending: undefined,
    },
    pendingBundle: undefined,
    // The bundle is here now: no longer read from its host.
    bundleUrl: undefined,
    bundleHash: undefined,
    followsUrl: undefined,
    manifest: undefined,
  };
  if (ready.bundleId !== existing.bundleId) Object.assign(app, await (await import("./origins")).newPlacement(app));
  await req((await store("readwrite")).put(app));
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
  const apps = await listApps();
  const bytes = new Uint8Array(bundle);
  const id = isSigned(bytes) ? parseSignedBundle(bytes).webBundleId : undefined;
  const match =
    (id && apps.find((a) => a.bundleId === id)) ||
    apps.find(
      (a) =>
        typeof a.source === "object" &&
        a.source?.kind === source.kind &&
        a.source.value === source.value,
    );
  if (match) return { app: await replaceBundle(match.id, bundle, source), updated: true };
  return { app: await installBundle(bundle, source), updated: false };
}

/**
 * Adds the app whose bundle is at a URL (the App Store, install links, an agent's install). Its host serves it: read by
 * range, nothing downloaded (src/lib/hosted.ts). Downloaded and installed whole only when it can't be read from there:
 * a bundle signed without a file list, or a URL its sandbox can't read (servedFrom).
 */
export async function installFromUrl(url: string): Promise<AppSummary> {
  const href = new URL(url, location.href).href;
  const hosted = servedFrom(href) ? await installHosted(href) : null;
  return hosted ?? installBundle(await fetchBundle(href), { kind: "url", value: href });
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

let migration: Promise<void> | undefined;
/**
 * Apps installed before signing hold unsigned bundles on random origins.
 * Each is signed once with a new key and moves to its did:key origin; data on
 * the old origin is left behind.
 */
function migrated(): Promise<void> {
  migration ??= (async () => {
    const all = (await req((await store("readonly")).getAll())) as InstalledApp[];
    for (const app of all.filter((a) => !a.bundleId)) {
      try {
        const { bundle, did } = await signWithNewKey(new Uint8Array(app.bundle));
        const buf = toBuffer(bundle);
        const next: InstalledApp = {
          ...app,
          key: await labelForId(did),
          bundleId: did,
          signedHere: did,
          bundle: buf,
          size: buf.byteLength,
          hash: await sha256Hex(buf),
          sandbox: undefined,
        };
        await req((await store("readwrite")).put(next));
      } catch (error) {
        console.warn(`[appos] could not sign ${app.name}; removing it`, error);
        await req((await store("readwrite")).delete(app.id));
      }
    }
  })().catch((error) => {
    migration = undefined;
    throw error;
  });
  return migration;
}

const APPS_CHANGED = "appos:apps-changed";

export function notifyAppsChanged() {
  window.dispatchEvent(new Event(APPS_CHANGED));
}

/** Calls `fn` whenever an app is installed or removed. */
export function onAppsChanged(fn: () => void): () => void {
  window.addEventListener(APPS_CHANGED, fn);
  return () => window.removeEventListener(APPS_CHANGED, fn);
}

export async function listApps(): Promise<AppSummary[]> {
  await migrated();
  const all = (await req((await store("readonly")).getAll())) as InstalledApp[];
  return sortApps(all.map(summarize), await getAppOrder());
}

/**
 * Orders apps by the saved home screen order. Apps missing from it, such as
 * new installs, go at the end by install time.
 */
export function sortApps<T extends Pick<AppSummary, "id" | "addedAt">>(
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

/** App ids in home screen order, as last saved. */
export async function getAppOrder(): Promise<string[]> {
  const ids = await req((await store("readonly", META)).get(ORDER_KEY));
  return Array.isArray(ids) ? ids : [];
}

export async function getApp(id: string): Promise<InstalledApp | undefined> {
  await migrated();
  return req((await store("readonly")).get(id));
}

export async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Merges fields into a stored app, leaving the bundle as it is. */
export async function updateApp(
  id: string,
  patch: Partial<
    Pick<
      InstalledApp,
      | "hash"
      | "sandbox"
      | "problem"
      | "version"
      | "build"
      | "updateUrl"
      | "channels"
      | "pendingBundle"
      | "lastOpenedAt"
      | "trust"
    >
  > & { updates?: Partial<UpdateState> },
  { notify = false }: { notify?: boolean } = {},
): Promise<void> {
  const s = await store("readwrite");
  const app = (await req(s.get(id))) as InstalledApp | undefined;
  if (!app) return;
  const { updates, ...rest } = patch;
  const next: InstalledApp = { ...app, ...rest };
  // Update state merges one level deep, in the same transaction.
  if (updates) next.updates = { ...app.updates, ...updates };
  await req(s.put(next));
  if (notify) notifyAppsChanged();
}

/**
 * Records how an app's move to its salted origin went (src/lib/origins.ts); with `runsOn`, it runs there from now on,
 * so what the shell knew of its old origin goes.
 */
export async function setOriginMove(id: string, move: OriginMove, runsOn?: string): Promise<void> {
  const s = await store("readwrite");
  const app = (await req(s.get(id))) as InstalledApp | undefined;
  if (!app) return;
  await req(s.put({ ...app, originMove: move, ...(runsOn ? { runsOn, sandbox: undefined } : {}) }));
  if (runsOn) notifyAppsChanged();
}

export async function removeApp(id: string): Promise<void> {
  await req((await store("readwrite")).delete(id));
  notifyAppsChanged();
}

export async function fetchBundle(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed: ${res.status} ${res.statusText}`);
  return res.arrayBuffer();
}
