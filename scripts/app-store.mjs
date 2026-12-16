// The App Store, as `pnpm app publish` uses it (scripts/app-publish.mjs): the
// newest build the cloud holds of an app, which the next build goes above, and the upload that puts a signed build
// live. The publisher's signature over the upload (partsProof) is its only credential (workers/dashboard/worker.ts storeUpload); the dashboard then
// serves it at the app's feed and file paths (workers/dashboard/store-uploads.ts), so installed copies update.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { partsProof, uploadParts } from "../workers/dashboard/src/lib/swbn/parts.ts";
import { readHead } from "../workers/dashboard/src/lib/swbn/range.ts";
import { hex } from "../workers/dashboard/src/lib/swbn/digest.ts";
import { parseAppBundle } from "../workers/dashboard/src/lib/swbn/sections.ts";
import { BUNDLE_MAX_BYTES } from "../workers/dashboard/src/lib/swbn/updates.ts";

const CLOUD = "https://appos.assistant-ui.workers.dev/api/cloud";

/**
 * The newest build of the app the cloud holds, as { version, build }; undefined for none. Its hash isn't asked for: the
 * cloud names a members-only app's to members alone (workers/dashboard/store.ts), and nobody signs in here.
 */
export async function newestBuild(did) {
  const res = await fetch(`${CLOUD}/bundles/${encodeURIComponent(did)}/latest`);
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`The appOS cloud's newest build of ${did} answered ${res.status}.`);
  const { version, build } = await res.json();
  if (!Number.isInteger(build)) throw new Error(`The appOS cloud's newest build of ${did} has no build number.`);
  return { version, build };
}

/** Whether the cloud holds a build of the app with this hash (verify.ts bundleHash): a build is public by its hash. */
async function holds(did, hash) {
  const res = await fetch(`${CLOUD}/bundles/${encodeURIComponent(did)}/${hash}/info`);
  if (res.status !== 404 && !res.ok) throw new Error(`The appOS cloud's build ${hash.slice(0, 16)}… of ${did} answered ${res.status}.`);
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

/**
 * The hash of the build `appos publish <app> --no-build` would sign from the app's dist/ (`appos pack` packs it the same
 * way): what the cloud knows a build by, so an app built as its newest build is found there by it. An appOS bundle's
 * build hash, which signing doesn't change; a build with a big file (signed as a .swbn) its .wbn's SHA-512.
 */
function packedHash(app) {
  const dir = mkdtempSync(join(tmpdir(), "app-pack-"));
  try {
    const out = join(dir, "app.wbn");
    execFileSync(process.execPath, [join(import.meta.dirname, "appos.mjs"), "pack", app, "--no-build", "--out", out], { stdio: ["ignore", "ignore", "inherit"] });
    const bytes = readFileSync(out);
    const head = parseAppBundle(bytes);
    return head ? hex(head.buildHash) : crypto.createHash("sha512").update(bytes).digest("hex");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Uploads a signed build (.wbn, or .swbn): live once it answers. Uploading the same file again answers the same. One over
 * 32 MB goes up in parts, read from the file a part at a time (workers/dashboard/src/lib/swbn/parts.ts). `key`, the file of the
 * key that signed it, signs the upload: the store takes one only from a holder of the app's key. Or `{ proof }`: the
 * proof Mint made with the key it holds when it signed the build (apps/mint/cli/sign-client.ts), good for 5 minutes.
 */
export async function upload(did, file, key) {
  const url = `${CLOUD}/store/${encodeURIComponent(did)}`;
  const answer = async (res) => {
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(`The App Store refused ${file}: ${body.message ?? body.error ?? res.status}`), { code: body.error });
    return body;
  };
  const { size } = statSync(file);
  const fd = await open(file);
  try {
    const read = async (start, end) => {
      const { bytesRead, buffer } = await fd.read(Buffer.alloc(end - start), 0, end - start, start);
      return buffer.subarray(0, bytesRead);
    };
    // The proof names this bundle: its hash, as its signed list names it.
    const hash = hex((await readHead({ read })).list.hash);
    const at = Date.now();
    const proof =
      typeof key === "object" ? key.proof : `at=${at}&sig=${crypto.sign(null, Buffer.from(partsProof(did, size, hash, at)), crypto.createPrivateKey(readFileSync(key))).toString("base64url")}`;
    if (size <= BUNDLE_MAX_BYTES) return answer(await fetch(`${url}?${proof}`, { method: "POST", body: readFileSync(file) }));
    return await uploadParts(async (method, query, body) => answer(await fetch(`${url}/parts?${query}`, { method, body })), read, size, proof);
  } finally {
    await fd.close();
  }
}
