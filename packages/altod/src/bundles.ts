// The builds altod keeps: a signed bundle (.wbn) the shell sends, checked as the cloud checks a deploy (the kit's
// verifyDeploy: signatures, the DID's keys, the actor module), with its LiveWorker module kept beside it.
// altod runs only code a kept build carries.
import { createHash, randomBytes } from "node:crypto";
import { lstatSync, openAsBlob, statSync, type Stats } from "node:fs";
import { link, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedGet, systemLookup, type Lookup } from "./egress.ts";
import {
  BUNDLE_HASH,
  DeployError,
  MAX_BUNDLE_BYTES,
  bundleFile,
  bundleManifest,
  fetchDidDocument,
  verifyDeploy,
  verifyStoredBundle,
} from "./kit.ts";
import type { BuildRow, Store } from "./store.ts";
import { cleanText } from "../../../workers/dashboard/src/lib/shown-name.ts";

export const bundlePath = (dataDir: string, hash: string) => join(dataDir, "builds", `${hash}.wbn`);
export const codePath = (dataDir: string, hash: string) => join(dataDir, "builds", `${hash}.js`);

const onDisk = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

type BundleStore = { store: Store; dataDir: string };

function storedBuild(store: Store, hash: string) {
  return BUNDLE_HASH.test(hash) ? store.build(hash) : undefined;
}

/** Try local recovery before asking the shell to resend a kept build. */
export async function keptBuild(o: BundleStore, hash: string): Promise<BuildRow | undefined> {
  const build = storedBuild(o.store, hash);
  if (!build) return;
  const hasModule = await moduleMatches(codePath(o.dataDir, hash), build.record);
  if (hasModule && onDisk(bundlePath(o.dataDir, hash))) return build;
  if (await recoverBundle(o.dataDir, build)) return build;
}

/** Check a kept .wbn once per file before handing it out. */
export async function bundleForDownload(o: BundleStore, hash: string): Promise<Blob | undefined> {
  const build = storedBuild(o.store, hash);
  if (!build) return;
  if (await recoverBundle(o.dataDir, build)) return openAsBlob(bundlePath(o.dataDir, hash));
}

// What each build calls its app, by hash, once read: a hash's bytes never change, and a bundle can be 32 MB.
const names = new Map<string, string | undefined>();

/**
 * The name in a kept build's signed manifest, cleaned and cut as the shell does for an app it has (bundle-meta.ts).
 * Undefined when it has none, or when its bundle can't be read: that one is asked again, as the shell may resend it.
 */
export async function buildName(o: BundleStore, hash: string): Promise<string | undefined> {
  if (names.has(hash)) return names.get(hash);
  try {
    const bundle = await bundleForDownload(o, hash);
    if (!bundle) return;
    const manifest = bundleManifest(new Uint8Array(await bundle.arrayBuffer()));
    const name = cleanText(manifest?.short_name, 80) ?? cleanText(manifest?.name, 80);
    names.set(hash, name);
    return name;
  } catch {
    return;
  }
}

// Recovery checks and restores a build's files once, never per request: callers at once share one, keyed by the
// bundle's path. A .wbn that passed isn't read again unless it changes or the module needs repair. A .swbn that
// failed isn't read again until it changes or RETRY_FAILED_MS passes.
const recoveries = new Map<string, Promise<boolean>>();
const verified = new Map<string, string>();
const failures = new Map<string, { stamp: string; until: number }>();
const RETRY_FAILED_MS = 10 * 60_000;

function recoverBundle(dataDir: string, build: BuildRow): Promise<boolean> {
  const key = bundlePath(dataDir, build.hash);
  let recovery = recoveries.get(key);
  if (!recovery) {
    recovery = restoreFiles(dataDir, build).finally(() => recoveries.delete(key));
    recoveries.set(key, recovery);
  }
  return recovery;
}

const stampOf = (path: string, file: Stats) =>
  `${path} ${file.ino} ${file.size} ${file.mtimeMs} ${file.ctimeMs}`;
const moduleHash = (code: Uint8Array) => createHash("sha256").update(code).digest("hex");

// A restore can change the extracted module alone. Share its hash across callers until that file changes.
const moduleHashes = new Map<string, { stamp: string; hash: Promise<string> }>();

async function moduleMatches(path: string, record: BuildRow["record"]): Promise<boolean> {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.size > MAX_BUNDLE_BYTES) return false;
  const stamp = stampOf(path, file);
  let cached = moduleHashes.get(path);
  if (cached?.stamp !== stamp) {
    cached = { stamp, hash: readFile(path).then(moduleHash) };
    moduleHashes.set(path, cached);
  }
  try {
    return (await cached.hash) === record.codeHash;
  } catch (e) {
    if (moduleHashes.get(path) === cached) moduleHashes.delete(path);
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw e;
  }
}

/**
 * Earlier hosts kept signed bundles as .swbn. If the .wbn is missing or damaged, try that copy
 * on the same request. Leave it in place even if it fails verification.
 */
async function restoreFiles(dataDir: string, { hash, record, did }: BuildRow): Promise<boolean> {
  if (record.bundleHash !== hash || record.did !== did || record.identity?.id !== did) return false;

  const bundle = bundlePath(dataDir, hash);
  const module = codePath(dataDir, hash);
  for (const source of [bundle, join(dataDir, "builds", `${hash}.swbn`)]) {
    const file = lstatSync(source, { throwIfNoEntry: false });
    if (!file) continue;
    if (!file.isFile()) return false;
    const current = source === bundle;
    const stamp = stampOf(source, file);
    if (current) {
      if (verified.get(bundle) === stamp && (await moduleMatches(module, record))) return true;
    } else {
      const failed = failures.get(bundle);
      if (failed?.stamp === stamp && failed.until > Date.now()) return false;
    }

    const bytes = file.size <= MAX_BUNDLE_BYTES ? await readFile(source) : undefined;
    if (!bytes || !(await verifies(bytes, hash, record))) {
      if (current) await removeIfSame(bundle, stamp);
      else if (bytes) failures.set(bundle, { stamp, until: Date.now() + RETRY_FAILED_MS });
      continue;
    }
    failures.delete(bundle);
    if (!(await moduleMatches(module, record))) {
      const code = moduleOf(bytes, record);
      if (!code) return false;
      await writeAtomic(module, code);
    }
    if (!current) return publishBundle(bundle, bytes, record);
    verified.set(bundle, stamp);
    return true;
  }
  return false;
}

/** Publish exactly the bytes checked, without replacing a concurrent recovery or upload. */
async function publishBundle(
  bundle: string,
  bytes: Uint8Array,
  record: BuildRow["record"],
): Promise<boolean> {
  const tmp = `${bundle}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, bytes, { mode: 0o600 });
    await link(tmp, bundle);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    // The download will open the file that won the race, so check that file too.
    const file = lstatSync(bundle, { throwIfNoEntry: false });
    if (!file?.isFile() || file.size > MAX_BUNDLE_BYTES) return false;
    return verifies(await readFile(bundle), record.bundleHash, record);
  } finally {
    await rm(tmp, { force: true });
  }
  return onDisk(bundle);
}

/** True if the bundle passes the offline checks as this build. */
async function verifies(bytes: Uint8Array, hash: string, record: BuildRow["record"]): Promise<boolean> {
  try {
    return (await verifyStoredBundle(bytes, record.identity)) === hash;
  } catch {
    return false;
  }
}

/** Keep the original bytes. Decoding the module as text can strip a UTF-8 byte order mark. */
function moduleOf(bytes: Uint8Array, record: BuildRow["record"]): Uint8Array | undefined {
  try {
    const code = record.backend && bundleFile(bytes, record.backend.main);
    if (code && moduleHash(code) === record.codeHash) return code;
  } catch {
    return;
  }
}

/** Removes the file at `path` unless it changed since `stamp` (a resend may have just written a good one). */
async function removeIfSame(path: string, stamp: string) {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (file && stampOf(path, file) === stamp) await rm(path, { force: true });
}

export async function keepBundle(
  o: { store: Store; dataDir: string; now: number; lookup?: Lookup },
  did: string,
  hash: string,
  bytes: Uint8Array,
): Promise<BuildRow> {
  const kept = o.store.build(hash);
  if (kept && kept.did !== did) throw new DeployError("That bundle is another app's.", "wrong-app", 422);
  const bundle = bundlePath(o.dataDir, hash);
  const module = codePath(o.dataDir, hash);
  const hasModule = kept && (await moduleMatches(module, kept.record));
  if (kept && hasModule && onDisk(bundle)) return kept;

  const lookup = o.lookup ?? systemLookup;
  // No `previous`, as in the cloud: a build older than another kept one is kept too, for a shell that is behind. What a
  // file may run is gate's (server.ts) and start's (files.ts) to say.
  const { record, bundle: signed } = await verifyDeploy(bytes, undefined, {
    now: o.now,
    // A did:web app's DID document (asked as /__alto/did?id=<did>), fetched from its publisher at a public address only.
    fetcher: (url) =>
      fetchDidDocument(new URL(url, "https://did.invalid"), (href, init) =>
        checkedGet(new URL(href), lookup, { signal: init?.signal ?? null, headers: init?.headers ?? {} }),
      ),
  });
  if (record.bundleHash !== hash) throw new DeployError(`That bundle's hash is ${record.bundleHash}, not the ${hash} it was sent as.`, "hash-mismatch", 422);
  if (record.did !== did) throw new DeployError(`That bundle is ${record.did}, not ${did}, the app this request is for.`, "wrong-app", 422);
  if (!record.backend) throw new DeployError("That app has no LiveWorkers (alto.actors), so it has nothing to run here.", "no-backend", 422);

  // Share a download's repair. Replacing an intact .wbn would interrupt anyone streaming it through openAsBlob.
  if (kept && onDisk(bundle) && (await recoverBundle(o.dataDir, kept))) return kept;
  const code = moduleOf(signed, kept?.record ?? record);
  if (!code)
    throw new DeployError(
      "The LiveWorker module doesn't match this build's recorded hash.",
      "hash-mismatch",
      422,
    );
  await mkdir(join(o.dataDir, "builds"), { recursive: true });
  // A partial restore can leave a damaged .wbn. Replace it before the module makes the build runnable.
  await writeAtomic(bundle, signed);
  if (!hasModule) await writeAtomic(module, code);
  if (kept) return kept;
  const row = { hash, did, record, kept: o.now };
  o.store.keepBuild(row);
  return row;
}

async function writeAtomic(path: string, data: Uint8Array) {
  // A name of its own: two shells sending the same build at once each write their own copy, and either rename wins.
  const tmp = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, path);
  } finally {
    await rm(tmp, { force: true });
  }
}
