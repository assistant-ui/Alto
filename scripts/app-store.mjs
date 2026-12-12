// The App Store, as `pnpm app publish` uses it (scripts/app-publish.mjs, docs-publish.mjs, riff-publish.mjs): the
// newest build the cloud holds of an app, which the next build goes above, and the upload that puts a signed build
// live. The bundle's signature is the upload's only credential (dashboard/worker.ts storeUpload); the dashboard then
// serves it at the app's feed and file paths (dashboard/store-uploads.ts), so installed copies update.
import { readFileSync } from "node:fs";

const CLOUD = "https://appos.assistant-ui.workers.dev/api/cloud";

/** The newest build of the app the cloud holds, as { version, build }; undefined for none. */
export async function newestBuild(did) {
  const res = await fetch(`${CLOUD}/bundles/${encodeURIComponent(did)}/latest`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`The appOS cloud's newest build of ${did} answered ${res.status}.`);
  const { version, build } = await res.json();
  if (!Number.isInteger(build)) throw new Error(`The appOS cloud's newest build of ${did} has no build number.`);
  return { version, build };
}

/**
 * The newest build the cloud holds, which the next build goes above. With none there it refuses, unless `first` (the
 * app's first release, `--first`: build 0, so the next is 1): a build numbered from 1 under copies already installed at
 * a higher one would never reach them, since installs never go down a build.
 */
export async function releasedBuild(did, first = false) {
  const newest = await newestBuild(did);
  if (newest) return newest;
  if (!first) throw new Error(`The App Store has no build of ${did}. For its first release, add --first.`);
  return { build: 0, version: undefined };
}

/** Uploads a signed build (.swbn): live once it answers. Uploading the same file again answers the same. */
export async function upload(did, file) {
  const res = await fetch(`${CLOUD}/store/${encodeURIComponent(did)}`, { method: "POST", body: readFileSync(file) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`The App Store refused ${file}: ${body.message ?? body.error ?? res.status}`);
  return body;
}
