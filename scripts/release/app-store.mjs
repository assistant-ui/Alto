// The App Store, as `pnpm app publish` uses it (scripts/app-publish.mjs): the
// newest build the cloud holds of an app, which the next build goes above, and the release of a built one: packed, signed
// by Mint and uploaded, live once that answers. The Board's release (assistant-ui/inbox apps/inbox/scripts/publish.mjs)
// calls these too, from a checkout of this repository at main. The publisher's signature over the upload (partsProof) is its only credential (the Worker's storeUpload); the dashboard then
// serves it at the app's feed and file paths (workers/dashboard/store-uploads.ts), so installed copies update.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UploadRefused } from "./app-releases.mjs";
import { committedApps } from "./committed-apps.mjs";
import { keyedDid, newDid, oldDid } from "../../workers/dashboard/app-moves.ts";
import { STORE_ORIGIN } from "../../packages/protocol/src/bundle-url.ts";
import { uploadParts } from "../../packages/app-bundle/src/swbn/parts.ts";
import { hex } from "../../packages/app-bundle/src/swbn/digest.ts";
import { parseAppBundle } from "../../packages/app-bundle/src/swbn/sections.ts";
import { BUNDLE_MAX_BYTES } from "../../packages/app-bundle/src/swbn/updates.ts";

const CLOUD = `${STORE_ORIGIN}/api/cloud`;

/**
 * The newest build of the app the cloud holds, as { version, build }; undefined for none. Its hash isn't asked for: the
 * cloud names a members-only app's to members alone (workers/dashboard/store.ts), and nobody signs in here.
 */
export async function newestBuild(did) {
  const res = await fetch(`${CLOUD}/bundles/${encodeURIComponent(did)}/latest`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`The Alto cloud's newest build of ${did} answered ${res.status}.`);
  const { version, build } = await res.json();
  if (!Number.isInteger(build)) throw new Error(`The Alto cloud's newest build of ${did} has no build number.`);
  return { version, build };
}

/**
 * The apps in `repo` whose manifest names their new DID while the host hasn't committed their move there: an app whose
 * DID document here is still its old DID's, or whose old DID wasn't one of ours (workers/dashboard/app-moves.ts keyedDid). A build of the new DID made before the commit
 * keeps its data apart from the app's for good, so none is released and no such manifest is pushed until then
 * (committed-apps.mjs; throws when the host can't say). `apps`: the folders to look at; the host is asked only when one
 * of them has a new DID to be sure of.
 */
export async function namedTooEarly(repo, apps) {
  const read = (path) => (existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined);
  const early = apps.filter(
    (app) =>
      read(join(repo, "apps", app, "manifest.json"))?.alto?.did === newDid(app) &&
      (keyedDid(app) || read(join(repo, "workers/dashboard/public/apps", app, "did.json"))?.id === oldDid(app)),
  );
  if (!early.length) return [];
  const committed = await committedApps();
  return early.filter((app) => !committed.has(app));
}

/** Whether the cloud holds a build of the app with this hash (verify.ts bundleHash): a build is public by its hash. */
async function holds(did, hash) {
  const res = await fetch(`${CLOUD}/bundles/${encodeURIComponent(did)}/${hash}/info`);
  if (res.status !== 404 && !res.ok) throw new Error(`The Alto cloud's build ${hash.slice(0, 16)}… of ${did} answered ${res.status}.`);
  return res.ok;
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

/**
 * Whether the app at `app` differs from the Store's newest build of `did`: `buildAs(version, build)` builds it into its
 * dist/ as that build, and the cloud is asked for a build with the packed .wbn's hash. One it holds is the newest
 * build itself (the hash covers the manifest's build number); one it doesn't is a change. Says which; undefined when the
 * Store has no build of it (nothing to compare: its first release is a person's call).
 */
export async function changedSinceNewest(did, app, title, buildAs) {
  const newest = await newestBuild(did);
  if (!newest) {
    console.log(`${title}: the App Store has no build of it, so nothing to compare (its first release is --first).`);
    return undefined;
  }
  buildAs(newest.version, newest.build);
  const changed = !(await holds(did, packedHash(app)));
  console.log(`${title}: ${changed ? "changed since" : "the same as"} ${newest.version} (build ${newest.build}), the App Store's newest.`);
  return changed;
}

/** Packs the app's dist/ as it is (`alto pack --no-build`): the .wbn's bytes. */
function pack(app, stdout) {
  const dir = mkdtempSync(join(tmpdir(), "app-pack-"));
  try {
    const out = join(dir, "app.wbn");
    execFileSync(process.execPath, [join(import.meta.dirname, "../alto.mjs"), "pack", app, "--no-build", "--out", out], { stdio: ["ignore", stdout, "inherit"] });
    return readFileSync(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The build in `app`'s dist/ as `did`, ready to go out: packed (the same .wbn changedSinceNewest compares), signed by Mint
 * and written to `file`. Answers the upload, with Mint's proof (good for 5 minutes): live once that returns { file, hash }. `who`
 * begins an error's line; `automatic`: a release nobody asked for by hand, whose missing key is "skipped:" in the
 * release job's summary.
 */
export async function signed(did, app, file, { who, automatic = false }) {
  // Only here: a deploy and the pre-push hook read builds' numbers from this file, and need none of Mint.
  const { MintRefused, signWithMint } = await import("../../packages/cli/dev/mint-client.ts");
  const { SignedOut } = await import("../../packages/cli/src/auth.ts");
  const bytes = pack(app, "inherit");
  let bundle;
  try {
    bundle = await signWithMint(bytes);
  } catch (e) {
    if (e instanceof SignedOut) throw new Error(`${who}: not signed in to Alto for Mint. Run: node ${join(import.meta.dirname, "../../apps/mint/cli/mint.ts")} login`);
    if (e instanceof MintRefused && e.code === "not-held") {
      throw new Error(`${who}: ${automatic ? "skipped: " : ""}${e.message} If Mint made its key for somebody else, they share it with the account signed in here: node apps/mint/cli/mint.ts key share ${did} <@its handle>. An app whose key Mint never had: mint key create, or key add.`);
    }
    throw new Error(`${who}: Mint didn't sign it: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (bundle.did !== did) throw new Error(`${who}: Mint signed it as ${bundle.did}, not ${did}.`);
  writeFileSync(file, bundle.bundle);
  return async () => {
    await upload(did, file, { proof: bundle.proof });
    return { file, hash: bundle.hash };
  };
}

/**
 * The hash of the build `alto publish <app> --no-build` would sign from the app's dist/ (`alto pack` packs it the same
 * way): what the cloud knows a build by, so an app built as its newest build is found there by it: its build hash,
 * which signing doesn't change.
 */
const packedHash = (app) => hex(parseAppBundle(pack(app, "ignore")).buildHash);

/**
 * Uploads a signed build (.wbn): live once it answers. Uploading the same file again answers the same. One over
 * 32 MB goes up in parts, read from the file a part at a time (uploadParts). `proof` is the
 * proof Mint made with the key it holds when it signed the build (signWithMint), good for 5 minutes:
 * the store takes an upload only from a holder of the app's key.
 */
async function upload(did, file, { proof }) {
  const url = `${CLOUD}/store/${encodeURIComponent(did)}`;
  const answer = async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      // A gateway error without the Store's answer leaves the outcome unknown.
      if (typeof body?.error !== "string") throw new Error(`The upload of ${file} answered ${res.status} without an App Store error.`);
      throw Object.assign(new UploadRefused(`The App Store refused ${file}: ${body.message ?? body.error}`), { code: body.error });
    }
    return body;
  };
  const { size } = statSync(file);
  const fd = await open(file);
  try {
    const read = async (start, end) => {
      const { bytesRead, buffer } = await fd.read(Buffer.alloc(end - start), 0, end - start, start);
      return buffer.subarray(0, bytesRead);
    };
    if (size <= BUNDLE_MAX_BYTES) return await answer(await fetch(`${url}?${proof}`, { method: "POST", body: readFileSync(file) }));
    return await uploadParts(async (method, query, body) => answer(await fetch(`${url}/parts?${query}`, { method, body })), read, size, proof);
  } finally {
    await fd.close();
  }
}
