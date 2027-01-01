import type { MoveOp, Trust } from "../../../../../packages/app-bundle/src/swbn/identity";
import type { Api, Heritage, ConnectionsInfo, FramePermission, ManifestInfo } from "../../../../../packages/app-bundle/src/swbn/manifest";
import type { UpdateEntry, UpdateMode } from "../../../../../packages/app-bundle/src/swbn/updates";
import type { RoleName } from "../../../../../packages/app-bundle/src/app-roles";
import { appManifest } from "../bundles/manifest";
import { compareReleases, type Release } from "../../../../../packages/app-bundle/src/swbn/release";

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
   * The DIDs of the apps on alto.town it is published as, one for each account that published
   * it from here: a DID is one person's. Only this device knows, and keeps them while the app isn't installed (PUBLISHED_PREFIX). One DID alone from before Dec 25, 2026.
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
   * A link or an address brought it here, not the person: "new" until they first press in it, then
   * "pressed". Missing on an app they added themselves, and on every app from before Dec 23, 2026.
   */
  fromLink?: "new" | "pressed";
  /**
   * It is only opened, not added: a link, another app or a preview of a file (as a "try") brought it, and the person hasn't pressed Add. It has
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
  /**
   * The people for whom a page of it keeps here what a file of theirs doesn't have, commands or words (alto:keeps-unsent,
   * packages/sdk/src/page/keeps-unsent.ts), each with when a page last said so. Alto asks the app's erase page about
   * their files before they sign out (files/drafts/local-drafts.ts), and about no other app's. A note goes once what the
   * app kept for them is erased, unless a page said so again since that sign-out: as for what is kept, what is newer stays.
   * An id alone is a note from before they had a time (Dec 30, 2026): it stays until a page says so again, so that person
   * is asked once more than needed rather than not at all.
   */
  keepsUnsent?: (string | { user: string; at: number })[];
  /** The last error the sandbox reported, such as a failed verification. */
  problem?: string;
  /** The signed manifest's "version" (display text when `build` is set). */
  version?: string;
  /** The signed manifest's alto.build: what orders updates. */
  build?: number;
  /** The signed manifest's alto.update: where newer builds are listed (the "stable" channel). */
  updateUrl?: string;
  /** The signed manifest's alto.home: the app opens on its home file. */
  home?: true;
  /** The signed manifest's alto.permissions: what its frame is delegated. */
  permissions?: FramePermission[];
  /** The signed manifest's alto.apis: the Alto APIs it may use. Undefined for a manifest from before it (`declares`). */
  apis?: Api[];
  /** The signed manifest's alto.network: what its backend may fetch, shown in App info. */
  network?: "public" | string[];
  /** The signed manifest's alto.embeddable: its pages other apps may show inside theirs. */
  embeddable?: string[];
  /** The signed manifest's alto.embeddableFiles: other apps may show its files inside theirs, read-only. */
  embeddableFiles?: true;
  /** The signed manifest's alto.movesIn: this build moves in what its frame kept for a device file (moveToHost). */
  movesIn?: true;
  /** No record's: this is a copy of the app to try (sandboxFile), which runs on an origin of its own (runtime/sandbox/origins.ts bootTarget), erased as it closes. */
  tried?: true;
  /** The signed manifest's alto.needsAccount: with movesIn, it makes no new file on this device (files/picker/picker.ts keepsFilesOnHosts). */
  needsAccount?: true;
  /** The signed manifest's alto.connections: what the app uses through Alto. */
  connections?: ConnectionsInfo;
  /** The apps whose pages or files it showed inside its own here (alto.embed, alto.embedFile), by DID: no manifest says so. */
  shows?: string[];
  /** The signed manifest's alto.roles: the OS roles it can fill, which Settings offers it for. */
  roles?: RoleName[];
  /** The signed manifest's alto.multiple: the picker picks several files, saved as a workspace. */
  multiple?: true;
  /** The signed manifest's alto.extension: shown after its files' names, never part of them. An app without one may keep files too (isAppItself). */
  extension?: string;
  /** The signed manifest's alto.startPage: it draws its own start page, so without a file it runs. */
  startPage?: true;
  /** The signed manifest's alto.placement: "server" when its files work best on an always-on host (the New dialog warns on a device). */
  placement?: "server";
  /** The signed manifest's alto.channels: more feeds by name, like beta. */
  channels?: Record<string, string>;
  /** The signed manifest's alto.heritage: the apps it was forked from, oldest first. Shown as credit, nothing more. */
  heritage?: Heritage[];
  /** OS updates for this app. */
  updates?: UpdateState;
  /** A whole update queued for the next launch. Hosted updates store only `updates.pending` metadata. */
  pendingBundle?: ArrayBuffer;
  /**
   * An app from a URL: `bundleId` is the URL, `bundle`
   * is empty, and the sandbox serves the URL's server. No signature, no
   * updates (it is always what the server serves), no cloud backend.
   */
  remote?: { url: string; start: string };
  /**
   * An app its host serves: a signed bundle read from this URL (one streamed GET when cold, by range
   * for the gaps) and checked against its signed head. `bundle` is empty: the code stays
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
   * or labelIn(bundleId, Alto's origin) for an app that doesn't salt. Missing or any other: an old
   * label, which bootTarget places anew before the app boots.
   */
  runsOn?: string;
  /**
   * What its sandbox origin checks its keys against, kept here (Trust): the identity the sandbox last
   * verified, with the DID's keys and when its DID was last read. Sent with every boot (sandboxTrust); the boot page
   * answers with the next. It outlives the origin's data. (Which builds may run there, the origin keeps itself.)
   */
  trust?: Trust;
  /** A draft apps may change (alto.drafts), as it runs in Developer: what Alto calls them. Never on an app kept here. */
  changedBy?: string;
  /**
   * A move of the app to another DID this device is carrying out: one the host committed, or, to
   * a did:key, an app made here moving to its new key. `error`: why its last try failed; and
   * `retryAt`, a did:key's, when it is tried again. Until it finishes the app stays on `from`.
   */
  moving?: { from: string; to: string; proof?: string; op?: MoveOp; error?: string; retryAt?: number };
  /**
   * Every DID the app ran as before the one it runs as now, oldest first: the copy of each keeps
   * the app's data from then until the app is removed, which erases them (formerOriginsOf). Read it with
   * movedFromOf: a record from before Dec 19, 2026 has the last one alone, as a string.
   */
  movedFrom?: string[] | string;
  /**
   * Records from Dec 18 and 19, 2026 (c00c92751) also kept each origin a relabel or a DID move left; only the DIDs they
   * name are read (movedFromOf), the origins and keys being found again from those. Never written now.
   */
  formerOrigins?: { bundleId?: unknown }[];
}

/** Whether a page of `app` said that it keeps here what a file of `user` doesn't have. */
export const keepsUnsentFor = (app: Pick<InstalledApp, "keepsUnsent">, user: string): boolean => !!app.keepsUnsent?.some((note) => (typeof note === "string" ? note : note.user) === user);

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
 * run there is the origin's own record (checkRan).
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
  /** The feed check that started last, in any window (checkForUpdate): only its answer is kept. */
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
  /** The highest build `feed` listed when it was last read (aheadOfFeed). */
  newest?: { feed: string; build?: number };
  /**
   * A verified update queued for the next launch. Hosted builds keep their URL (`src`). `name` and `icon` are the
   * build's own (asQueued); no name on one queued before Dec 23, 2026.
   */
  pending?: { version: string; build?: number; hash: string; src?: string; name?: string; icon?: string };
  /** The last update that was applied. */
  updated?: { from?: string; fromBuild?: number; version: string; build?: number; at: number };
  /**
   * A newer build whose alto.network lists hosts the installed one doesn't (`hosts`, "public" for any): held until
   * the person allows it as the app opens (askHeld). `from` and `src` say where it is installed from then.
   */
  held?: { version: string; build?: number; hash: string; hosts: string[]; from: "feed" | "host" | "cloud"; src: string; allowed?: true };
}

/**
 * What stays held once `installed` is the app's build: nothing when that is the held build or a newer one. A record
 * that takes a build keeps only this, so an Allow serves the build it was given for and no later one.
 */
export const heldAfter = (held: UpdateState["held"], installed: Release): UpdateState["held"] => (held && compareReleases(held, installed) > 0 ? held : undefined);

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
  /** The build the origin serves, as the boot page checked it: a quick open asks for this one only. */
  bundleHash?: string;
}

/**
 * Where the app came from and how it behaves under updates: "did", its DID for an app
 * got from a URL, the store or an upload with a feed to follow; a dropped or picked file with none (browsers expose
 * only its name), an `alto push` slot, a promoted dev app's name, or "Fork of <name>" for a fork made here;
 * or "url", an app from a URL (a server's, no DID). Installs before AUI-964 may store a signed app's
 * URL or file name: read as its DID (stored()).
 */
export interface AppSource {
  kind: "file" | "url" | "did" | "push" | "dev" | "fork";
  value: string;
  /**
   * A fork made here: the DID of the app it was forked from, as the shell wrote it down when it made the fork.
   * This record, never the bundle's own alto.heritage, says whose fork an app is.
   */
  of?: string;
}

/** How an app that is only opened came here (InstalledApp.brought), last. `by`: the app that handed it over; none for a link. */
export interface Brought {
  at: number;
  /** A link or an app brought it, or a try. None: from before Dec 26, 2026, noon PT. */
  as?: "link" | "try";
  by?: { name: string; did: string };
  /** The person closed its bar. */
  quiet?: true;
  /** They were told, as its tab closed, how long it stays. */
  told?: true;
}

export type AppSummary = Omit<InstalledApp, "bundle" | "pendingBundle"> & {
  /** Its manifest's description: what the app is, in a line. Read from the bundle for the list, never stored. */
  description?: string;
  /** Its manifest's screens, read as the description is: a record from before Alto knew them has none to go stale. */
  screens?: ManifestInfo["screens"];
};

/**
 * Where an app came from, as App info shows it: its DID for an app got from a URL, the store
 * or an upload with a feed; "Uploaded file" for an upload with none; else what it was (a push slot, a dev app, a fork, a
 * server's URL), falling back to its name.
 */
export function sourceLabel(app: Pick<InstalledApp, "name" | "source">): string {
  if (app.source?.kind === "file") return "Uploaded file";
  return app.source?.value || app.name;
}

/**
 * A build made on this machine: an `alto push` slot (or an `alto dev` slot, which it pushed before it served its builds
 * itself), or a Dev page app. Its tab says "dev".
 */
export function isDevBuild(app: Pick<InstalledApp, "source">): boolean {
  return app.source?.kind === "push" || app.source?.kind === "dev";
}

/** The id of an app `alto dev` serves starts with this. */
export const DEV_RUN = "dev-run-";

/** Whether an app is one `alto dev` serves: half-written, on its developer's own page. */
export const isDevRun = (app: Pick<InstalledApp, "id">): boolean => app.id.startsWith(DEV_RUN);

export type Provenance = "created" | "imported";

/**
 * The app by the name and icon of its queued update, which it opens as: what Home, Search and every list show, as the
 * App Store does. An open file's tab keeps the installed build's until it moves, as its page still says that name.
 */
export function asQueued<T extends Pick<InstalledApp, "name" | "icon" | "updates">>(app: T): T {
  const pending = app.updates?.pending;
  return pending?.name ? { ...app, name: pending.name, icon: pending.icon } : app;
}

export function summarize(app: InstalledApp): AppSummary {
  const { bundle: _, pendingBundle: __, ...summary } = asQueued(app);
  const { description, screens } = appManifest(app);
  return { ...summary, ...(description && { description }), ...(import.meta.env?.VITE_APP_SCREENS === "1" && screens && { screens }) };
}

/** Whether the record `app` (none: gone) is still the install `asked` names. */
export const sameInstall = (app: Pick<InstalledApp, "install"> | undefined, asked: Pick<InstalledApp, "install">) => !!app && app.install === asked.install;
/** What a removal stops with when the app was installed again since. */
export const replaced = (name: string) => Object.assign(new Error(`${name} was installed again after you asked to remove it, so it was kept.`), { code: "replaced" });

/** What an app record keeps of its build's manifest: every install and update writes these together. */
export function manifestFields(m: ManifestInfo): Pick<
  InstalledApp,
  "version" | "build" | "updateUrl" | "channels" | "heritage" | "home" | "multiple" | "extension" | "startPage" | "placement" | "permissions" | "apis" | "network" | "embeddable" | "embeddableFiles" | "movesIn" | "needsAccount" | "connections" | "roles"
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
    needsAccount: m.needsAccount,
    connections: m.connections,
    roles: m.roles,
  };
}
