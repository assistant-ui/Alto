// App Store builds uploaded to the cloud (POST /api/cloud/store/<DID>, dashboard/worker.ts). The bundle's signature
// is the credential, and the cloud keeps the newest few (AppStore.publish in cloud/worker.ts). The dashboard lists
// them in the app's feed beside the builds committed to public/apps/, and serves the newest at the app's bundle path:
// an upload goes live with no commit.
import catalog from "../public/apps/catalog.json";
import { normalize } from "./store";

/** An uploaded build, as the cloud lists them: newest first. */
export interface Upload {
  version: string;
  build: number;
  hash: string;
}

/** A feed (public/apps/<app>/updates.json) as far as this file reads it. */
export interface Feed {
  versions?: { build?: unknown }[];
}

/** The newest build the app's committed feed lists, from the dashboard to the cloud: an upload must be above it. */
export const COMMITTED_BUILD = "x-appos-committed-build";

const files = new Map<string, { did: string; kind: "feed" | "bundle" }>();
for (const app of catalog.apps) {
  files.set(`/apps/${app.feed}`.toLowerCase(), { did: app.id, kind: "feed" });
  files.set(`/apps/${app.bundle}`.toLowerCase(), { did: app.id, kind: "bundle" });
}

/** The catalog app whose feed or bundle is at this path, if any. */
export function catalogFile(pathname: string): { did: string; kind: "feed" | "bundle" } | undefined {
  return files.get(normalize(pathname));
}

/** A catalog app's feed path; undefined for an app the catalog doesn't list. */
export function feedPath(did: string): string | undefined {
  const app = catalog.apps.find((a) => a.id === did);
  return app && `/apps/${app.feed}`;
}

/** Where an uploaded build's bytes are: the cloud's public bundle by hash. */
export const uploadSrc = (did: string, hash: string) => `/api/cloud/bundles/${encodeURIComponent(did)}/${hash}`;

const buildOf = (v: { build?: unknown }) => (Number.isInteger(v.build) ? (v.build as number) : 0);

/** The newest build a feed lists; 0 for none. */
export function topBuild(feed: Feed): number {
  return Math.max(0, ...(feed.versions ?? []).map(buildOf));
}

/** The committed feed with the uploads added, newest build first. An upload replaces a committed entry of its build. */
export function withUploads<F extends Feed>(committed: F, uploads: Upload[], did: string): F {
  if (uploads.length === 0) return committed;
  const uploaded = new Set(uploads.map((u) => u.build));
  const versions = [
    ...uploads.map((u) => ({ version: u.version, build: u.build, src: uploadSrc(did, u.hash), hash: u.hash })),
    ...(committed.versions ?? []).filter((v) => !uploaded.has(buildOf(v))),
  ].sort((a, b) => buildOf(b) - buildOf(a));
  return { ...committed, versions };
}
