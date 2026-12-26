// App Store builds uploaded to the cloud (POST /api/cloud/store/<DID>, workers/dashboard/worker.ts) by `pnpm app publish`
// (scripts/app-store.mjs). The bundle's signature is the credential, and the cloud keeps the newest few
// (AppStore.fetch at /put?publish in workers/cloud/worker.ts). The dashboard serves them as the app's feed and at its file paths: the
// stable bundle path, each build's own file name and its CLI. public/apps/ keeps only the DID documents, icons and
// catalog (most icons are the apps' own, copied in by scripts/app-icons.ts).
import catalog from "./public/apps/catalog.json";
import didkeyMoves from "./didkey-moves.json";
import { normalize } from "./store";
import { isTeamOnly } from "./team-apps";
import { bundleUrl } from "./src/lib/bundle-url";
import { keyedDid, MOVE_PROOFS, movedAway, NEW_HOST, newApp, newDid, newFeedPath, oldDid } from "./app-moves";

/** An uploaded build, as the cloud lists them: newest first. */
export interface Upload {
  version: string;
  build: number;
  hash: string;
}

/**
 * The Board before its did:web DID, which the catalog no longer lists: its last build, 0.0.14, still runs installed.
 * Remove on Jan 12, 2027, with boot-manifest.ts's fallback paths.
 */
const UNLISTED = [{ id: "did:key:z6MktEmoxXEPsrSB5N5F9UiskX3i1iA623mS3u6818AcyUag", feed: "board/updates.json", bundle: "board/board.wbn" }];
const LISTED = [...catalog.apps, ...UNLISTED].filter((a) => !/^[a-z]+:/i.test(a.feed));

/**
 * An app this dashboard is the DID host of, by its folder: did:web:appos.assistant-ui.workers.dev:apps:<name>, whose
 * DID document is public/apps/<name>/did.json. Its feed is <name>/updates.json and its bundle <name>/<name>.wbn,
 * listed in the catalog or not. `pnpm app:new` now makes did:web:alto-os.com:apps:<name> instead, its feed
 * and its files on alto-os.com (worker.ts appFile reads that from its did.json).
 */
const OWN_APP = /^did:web:appos\.assistant-ui\.workers\.dev:apps:([a-z0-9][a-z0-9-]{0,62})$/;

/**
 * What a path in an app's folder is: its feed, its stable bundle, one build's file (`<name>-<version>-<build>.wbn`),
 * or a CLI. `own` names the folder of an app found by OWN_APP alone: it is one only if its did.json is there.
 */
type AppFile = ({ kind: "feed" | "bundle" } | { kind: "build"; build: number } | { kind: "cli"; file: string }) & { did: string; own?: string };

const files = new Map<string, { did: string; kind: "feed" | "bundle" }>();
const dirs = new Map<string, string>();
for (const app of LISTED) {
  files.set(`/apps/${app.feed}`.toLowerCase(), { did: app.id, kind: "feed" });
  files.set(`/apps/${app.bundle}`.toLowerCase(), { did: app.id, kind: "bundle" });
  dirs.set(`/apps/${app.feed}`.toLowerCase().replace(/\/[^/]*$/, ""), app.id);
}

/**
 * The published app whose file is at this path on `host`, if any. On alto-os.com, <app>/feed.json is the feed of the
 * app's new DID there (app-moves.ts); every other file is the same on both hosts. A moved app's updates.json stays its
 * old DID's feed, whose document names it: a copy held on the old DID refuses the new one's builds.
 */
export function appFileAt(pathname: string, host?: string): AppFile | undefined {
  const p = normalize(pathname);
  const moved = host === NEW_HOST ? /^\/apps\/([a-z0-9][a-z0-9-]{0,62})\/feed\.json$/.exec(p)?.[1] : undefined;
  if (moved) return { did: newDid(moved), kind: "feed", own: moved };
  // A listed app's bundle at .swbn too: the address before Alto bundles (AUI-846), in links and installs from before.
  // Remove on Jan 12, 2027, with the build-number route (worker.ts buildHashes).
  const listed = files.get(p) ?? (p.endsWith(".swbn") ? files.get(`${p.slice(0, -".swbn".length)}.wbn`) : undefined);
  if (listed) return listed;
  const m = /^(.*)\/([^/]+)$/.exec(p);
  if (!m) return undefined;
  const [, dir, name] = m as unknown as [string, string, string];
  let did = dirs.get(dir);
  let own: string | undefined;
  if (!did) {
    own = /^\/apps\/([a-z0-9][a-z0-9-]{0,62})$/.exec(dir)?.[1];
    if (!own) return undefined;
    did = `did:web:appos.assistant-ui.workers.dev:apps:${own}`;
  }
  const app = newApp(did);
  if (name === "updates.json") return { did: (app && (keyedDid(app) ?? (movedAway(oldDid(app)) ? oldDid(app) : undefined))) ?? did, kind: "feed", own };
  // .swbn: the address before Alto bundles (AUI-846), as above.
  if (own && (name === `${own}.wbn` || name === `${own}.swbn`)) return { did, kind: "bundle", own };
  const build = /-(\d{1,9})\.s?wbn$/.exec(name);
  if (build) return { did, kind: "build", build: Number(build[1]), own };
  // An app's CLI (manifest alto.cli): in its build, at /<command>.mjs.
  if (/^[a-z][a-z0-9-]{0,31}\.mjs$/.test(name)) return { did, kind: "cli", file: `/${name}`, own };
  return undefined;
}

/** The new DIDs of the apps that moved, or whose move is on, and the did:keys among their old ones. */
const MOVES: ReadonlySet<string> = new Set([...Object.keys(MOVE_PROOFS).map(newDid), ...Object.keys(didkeyMoves).map(newDid), ...Object.values(didkeyMoves).map((m) => m.did)]);

/**
 * Whether the feed of `did` may list no build: a moved app's old DID may have none left, and its new one none yet. An
 * empty feed reads as up to date; on a device, one that isn't there is a failed check.
 */
export const mayListNone = (did: string): boolean => movedAway(did) || MOVES.has(did);

/** A published app's feed path; undefined for an app the dashboard doesn't serve. */
export function feedPath(did: string): string | undefined {
  const app = LISTED.find((a) => a.id === did);
  if (app) return `/apps/${app.feed}`;
  const own = OWN_APP.exec(did)?.[1];
  if (own) return `/apps/${own}/updates.json`;
  const keyed = Object.entries(didkeyMoves).find(([, op]) => op.did === did)?.[0];
  if (keyed) return `/apps/${keyed}/updates.json`;
  const moved = newApp(did);
  return moved && newFeedPath(moved);
}


/**
 * The app's feed: its uploads, each at its public address by hash, so an app's sandbox, which can't send a sign-in,
 * opens a members-only app's build (workers/dashboard/store.ts) by range like any other. Who may see the app stays with the
 * feed and the catalog, which are members-only; the bytes are for anyone who has the hash.
 */
export function uploadsFeed(uploads: Upload[], did: string) {
  return { versions: uploads.map((u) => ({ version: u.version, build: u.build, src: bundleUrl(did, u.hash), hash: u.hash })) };
}

/** The catalog as this person gets it: the apps offered to the team alone (team-apps.ts) are in the team's only. */
export const catalogFor = (team: boolean) => ({ apps: team ? catalog.apps : catalog.apps.filter((a) => !isTeamOnly(a.id)) });

/** Only the member-gated catalog may advertise these URLs. External feeds still resolve on Open. */
export async function storeCatalog(team: boolean, read: (dids: string[]) => Promise<Record<string, Upload>>) {
  const { apps } = catalogFor(team);
  const dids = apps.filter((a) => !/^[a-z]+:/i.test(a.feed)).map((a) => a.id);
  const heads = await read(dids);
  return {
    apps: apps.map((app) => {
      const head = heads[app.id];
      return head && dids.includes(app.id) ? { ...app, latest: { ...head, src: bundleUrl(app.id, head.hash) } } : app;
    }),
  };
}
