// The builds altod keeps: a signed bundle (.wbn) the shell sends, checked as the cloud checks a deploy (the kit's
// verifyDeploy: signatures, the DID's keys, the actor module), with its LiveWorker module kept beside it.
// altod runs only code a kept build carries.
import { createHash, randomBytes } from "node:crypto";
import { constants, lstatSync, openAsBlob, statSync, type Stats } from "node:fs";
import { access, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { checkedGet, systemLookup, type Lookup } from "./egress.ts";
import {
  BUNDLE_HASH,
  DeployError,
  MAX_BUNDLE_BYTES,
  bundleFile,
  bundleManifest,
  fetchDidDocument,
  labelForId,
  verifyDeploy,
  verifyStoredBundle,
} from "./kit.ts";
import type { BuildRow, Store } from "./store.ts";
import { checkFloor } from "./withdrawn.ts";
import { cleanText } from "../../protocol/src/shown-name.ts";

const bundlePath = (dataDir: string, hash: string) => join(dataDir, "builds", `${hash}.wbn`);
export const codePath = (dataDir: string, hash: string) => join(dataDir, "builds", `${hash}.js`);

const onDisk = (path: string) => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
const isFolder = (path: string) => lstatSync(path, { throwIfNoEntry: false })?.isDirectory();

type BundleStore = { store: Store; dataDir: string };

function storedBuild(store: Store, hash: string) {
  return BUNDLE_HASH.test(hash) ? store.build(hash) : undefined;
}

/** A build whose module can run here, restored from a signed copy if need be. A good module runs without one. */
export async function runnableBuild(o: BundleStore, hash: string): Promise<BuildRow | undefined> {
  const build = storedBuild(o.store, hash);
  if (!build) return;
  if (await moduleMatches(codePath(o.dataDir, hash), build.record)) return build;
  if (await recoverBundle(o.dataDir, build, "module")) return build;
}

/**
 * The same for a shell, which can send the build again: undefined also when the module is good but a download would
 * find no signed bundle (recoverBundle, as bundleForDownload asks it) and a resend could put one there.
 */
export async function keptBuild(o: BundleStore, hash: string): Promise<BuildRow | undefined> {
  const build = await runnableBuild(o, hash);
  if (!build) return;
  asked.set(bundlePath(o.dataDir, hash), performance.now());
  try {
    if (await recoverBundle(o.dataDir, build, "bundle")) return build;
    await access(join(o.dataDir, "builds"), constants.W_OK | constants.X_OK);
    // A folder there: a resend can't take its place.
    if (isFolder(bundlePath(o.dataDir, hash))) return build;
  } catch {
    // It can't be written now, or a read failed in a way that can pass: neither keeps a good module from running.
    return build;
  }
}

/** When a shell last ran or sent each build, in this process. */
const asked = new Map<string, number>();

/**
 * Removes the app's builds that no file needs (store.dropBuild), but for `listed`, its feed's newest, and those a shell
 * asked for in the last `idleMs`, which may be about to make a file of one. A shell that runs one sends it again.
 */
export async function pruneBuilds(o: BundleStore, did: string, listed: string | undefined, idleMs: number): Promise<void> {
  for (const { hash } of o.store.builds(did)) {
    const path = bundlePath(o.dataDir, hash);
    // Since this process started, for one it wasn't asked for: that may have been just before.
    if (hash === listed || performance.now() - (asked.get(path) ?? 0) < idleMs || !o.store.dropBuild(hash)) continue;
    asked.delete(path);
    names.delete(hash);
    for (const ext of ["js", "wbn", "swbn"]) await rm(join(o.dataDir, "builds", `${hash}.${ext}`), { force: true });
  }
}

/** Check a kept .wbn once per file before handing it out. */
export async function bundleForDownload(o: BundleStore, hash: string): Promise<Blob | undefined> {
  const build = storedBuild(o.store, hash);
  if (!build) return;
  if (await recoverBundle(o.dataDir, build, "bundle"))
    return openAsBlob(bundlePath(o.dataDir, hash));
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
// bundle's path. A .wbn that passed isn't read again unless it changes or the module needs repair. A copy that
// failed isn't read again until it changes or RETRY_FAILED_MS passes. No copy is ever removed, only replaced by one that
// passed.
type Recovery =
  | false
  | { bundle: boolean | NodeJS.ErrnoException; module: true | NodeJS.ErrnoException };
const recoveries = new Map<string, Promise<Recovery>>();
const verified = new Map<string, string>();
const failures = new Map<string, { stamp: string; until: number }>();
const RETRY_FAILED_MS = 10 * 60_000;
// A good copy whose writing failed (no rights, a full disk, a folder named as its module): how that ended, given again until one of
// its files or the rights on builds/ change or RETRY_WRITE_MS passes. A download needs no sign-in, so it must not
// check and write up to 32 MB each time.
const blocked = new Map<string, { state: string; until: number; ended: Promise<Recovery> }>();
const RETRY_WRITE_MS = 10_000;

/** What decides whether a build's files can be restored, as it is now. */
function stateOf(dataDir: string, hash: string): string | undefined {
  const builds = join(dataDir, "builds");
  const dir = statSync(builds, { throwIfNoEntry: false });
  if (!dir) return;
  const files = ["js", "wbn", "swbn"].map((ext) => {
    const path = join(builds, `${hash}.${ext}`);
    const file = lstatSync(path, { throwIfNoEntry: false });
    return file ? stampOf(path, file) : "";
  });
  return [dir.ino, dir.mode, dir.uid, ...files].join(" ");
}

async function recoverBundle(
  dataDir: string,
  build: BuildRow,
  need: "bundle" | "module" | "both" = "both",
): Promise<boolean> {
  const key = bundlePath(dataDir, build.hash);
  let recovery = recoveries.get(key);
  const last = recovery ? undefined : blocked.get(key);
  if (last && last.until > performance.now() && last.state === stateOf(dataDir, build.hash))
    recovery = last.ended;
  if (!recovery) {
    recovery = restoreFiles(dataDir, build).finally(() => recoveries.delete(key));
    recoveries.set(key, recovery);
  }
  // Runs and downloads can each use one repaired file. A resend needs both.
  const result = await recovery;
  if (!result) return false;
  if (need !== "module" && typeof result.bundle !== "boolean") throw result.bundle;
  if (need !== "bundle" && result.module !== true) throw result.module;
  return need === "module" || result.bundle === true;
}

const stampOf = (path: string, file: Stats) =>
  `${path} ${file.ino} ${file.size} ${file.mtimeMs} ${file.ctimeMs}`;
const moduleHash = (code: Uint8Array) => createHash("sha256").update(code).digest("hex");

// A restore can change the extracted module alone. Share its hash across callers until that file changes.
const moduleHashes = new Map<string, { stamp: string; hash: Promise<string | undefined> }>();

async function moduleMatches(path: string, record: BuildRow["record"]): Promise<boolean> {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.size > MAX_BUNDLE_BYTES) return false;
  const stamp = stampOf(path, file);
  let cached = moduleHashes.get(path);
  if (cached?.stamp !== stamp) {
    cached = { stamp, hash: readFile(path).then(moduleHash, () => undefined) };
    moduleHashes.set(path, cached);
  }
  let hash: string | undefined;
  try {
    hash = await cached.hash;
    return hash !== undefined && hash === record.codeHash;
  } finally {
    if (hash === undefined && moduleHashes.get(path) === cached) moduleHashes.delete(path);
  }
}

/** A denied read says nothing about the signed bytes. Keep them until a replacement passes verification. */
function ifDenied(e: NodeJS.ErrnoException): "denied" {
  if (e.code !== "EACCES" && e.code !== "EPERM") throw e;
  return "denied";
}

function writeError(e: unknown): NodeJS.ErrnoException {
  const error = e as NodeJS.ErrnoException;
  if (!error?.syscall) throw e;
  return error;
}

/**
 * Earlier hosts kept signed bundles as .swbn. If the .wbn is missing, damaged or unreadable, try that copy
 * on the same request.
 */
async function restoreFiles(dataDir: string, { hash, record, did }: BuildRow): Promise<Recovery> {
  // Its identity is the DID it is signed as: a newer one than `did` for an app that moved (moved.ts).
  if (record.bundleHash !== hash || record.did !== did || !record.identity?.id) return false;

  const bundle = bundlePath(dataDir, hash);
  const module = codePath(dataDir, hash);
  async function restoreModule(bytes?: Uint8Array): Promise<boolean | NodeJS.ErrnoException> {
    try {
      if (await moduleMatches(module, record)) return true;
      const code = bytes && moduleOf(bytes, record);
      if (!code) return false;
      await writeAtomic(module, code);
      return true;
    } catch (e) {
      const moduleError = writeError(e);
      console.warn(`[altod] Could not restore builds/${hash}.js (${moduleError.code}).`);
      return moduleError;
    }
  }

  /** The .wbn that can't be handed out: damaged, too large, a link, or altod may not read it. */
  let unusable: string | undefined;
  for (const source of [bundle, join(dataDir, "builds", `${hash}.swbn`)]) {
    const file = lstatSync(source, { throwIfNoEntry: false });
    if (!file) continue;
    const current = source === bundle;
    const stamp = stampOf(source, file);
    const folder = file.isDirectory();
    if (current && (folder || verified.get(bundle) === stamp)) {
      const result = await restoreModule();
      if (result) return { bundle: !folder, module: result };
      if (folder) continue;
    }
    if (current) unusable = stamp;
    if (!file.isFile() || file.size > MAX_BUNDLE_BYTES) continue;
    const failed = failures.get(source);
    if (failed?.stamp === stamp && failed.until > performance.now()) continue;

    const bytes = await readFile(source).catch(ifDenied);
    if (bytes === "denied") continue;
    if (!(await verifies(bytes, hash, record))) {
      failures.set(source, { stamp, until: performance.now() + RETRY_FAILED_MS });
      continue;
    }
    failures.delete(source);
    if (current) verified.set(bundle, stamp);
    const write = async (): Promise<Recovery> => {
      const result = await restoreModule(bytes);
      if (!result) return false;
      if (current || isFolder(bundle)) return { bundle: current, module: result };
      const published = await publishBundle(bundle, bytes, record, unusable).catch(writeError);
      return { bundle: published, module: result };
    };
    const ended = write();
    const done = await ended.catch(() => undefined);
    const state =
      done && done.bundle === true && done.module === true ? undefined : stateOf(dataDir, hash);
    if (state) blocked.set(bundle, { state, until: performance.now() + RETRY_WRITE_MS, ended });
    else blocked.delete(bundle);
    return ended;
  }
  return false;
}

// Share only publication, after each upload verifies. Two writers could otherwise both see the
// same damaged file before either rename finishes, interrupting openAsBlob on the first good copy.
const publications = new Map<string, Promise<boolean>>();

function publishBundle(...args: Parameters<typeof writeBundle>) {
  const [bundle] = args;
  let publishing = publications.get(bundle);
  if (!publishing) {
    publishing = writeBundle(...args).finally(() => publications.delete(bundle));
    publications.set(bundle, publishing);
  }
  return publishing;
}

/** Publish exactly the bytes checked, without replacing a concurrent recovery or upload. */
async function writeBundle(
  bundle: string,
  bytes: Uint8Array,
  record: BuildRow["record"],
  unusable: string | undefined,
): Promise<boolean> {
  const tmp = `${bundle}.${randomBytes(8).toString("hex")}.tmp`;
  try {
    await writeFile(tmp, bytes, { mode: 0o600 });
    // Only this host holds the folder, and publications serializes writes to this path.
    const file = lstatSync(bundle, { throwIfNoEntry: false });
    if (file && stampOf(bundle, file) !== unusable) {
      if (!file.isFile() || file.size > MAX_BUNDLE_BYTES) return false;
      return verifies(await readFile(bundle), record.bundleHash, record);
    }
    await rename(tmp, bundle);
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

export async function keepBundle(
  o: { store: Store; dataDir: string; now: number; lookup?: Lookup; heard: (identity: BuildRow["record"]["identity"], at: number) => void },
  did: string,
  hash: string,
  bytes: Uint8Array,
): Promise<BuildRow> {
  asked.set(bundlePath(o.dataDir, hash), performance.now());
  const kept = o.store.build(hash);
  if (kept && kept.did !== did) throw new DeployError("That bundle is another app's.", "wrong-app", 422);
  if (kept && (await recoverBundle(o.dataDir, kept))) return kept;

  const lookup = o.lookup ?? systemLookup;
  // No `previous`, as in the cloud: a build older than another kept one is kept too, for a shell that is behind. What a
  // file may run is gate's and start's to say.
  const { record: checked, bundle: signed } = await verifyDeploy(bytes, undefined, {
    now: o.now,
    // A did:web app's DID document (asked as /__alto/did?id=<did>), fetched from its publisher at a public address only.
    fetcher: (url) =>
      fetchDidDocument(new URL(url, "https://did.invalid"), (href, init) =>
        checkedGet(new URL(href), lookup, { signal: init?.signal ?? null, headers: init?.headers ?? {} }),
      ),
  });
  // Signed as a DID the app moved to, it is kept under the app's first here, where its files are.
  const record = o.store.didsOf(did).includes(checked.did) && checked.did !== did ? { ...checked, did, label: await labelForId(did) } : checked;
  if (record.bundleHash !== hash) throw new DeployError(`That bundle's hash is ${record.bundleHash}, not the ${hash} it was sent as.`, "hash-mismatch", 422);
  if (record.did !== did) throw new DeployError(`That bundle is ${record.did}, not ${did}, the app this request is for.`, "wrong-app", 422);
  if (!record.backend) throw new DeployError("That app has no LiveWorkers (alto.actors), so it has nothing to run here.", "no-backend", 422);

  o.heard(record.identity, o.now);
  const current = kept ?? o.store.build(hash);
  // One that is kept is sent again for the files that run it, and none of them has another to run.
  if (!current) checkFloor(record, record.identity.floor);
  const row = current ?? { hash, did, record, kept: o.now };
  await keepFiles(o.dataDir, row, signed, current !== undefined);
  // The app's move was taken meanwhile: under the newer DID alone, no file would find this build.
  const home = o.store.keptDid(did);
  if (home !== did) return keepBundle(o, home, hash, bytes);
  if (!current) o.store.keepBuild(row);
  return row;
}

async function keepFiles(dataDir: string, row: BuildRow, signed: Uint8Array, known: boolean) {
  // The first writer may have finished during verification, or published the .wbn before its module failed.
  const { hash, record } = row;
  const bundle = bundlePath(dataDir, hash);
  const file = lstatSync(bundle, { throwIfNoEntry: false });
  if (file?.isFile()) {
    // An earlier recovery may still be reading the file this one replaced.
    await recoveries.get(bundle);
    if (await recoverBundle(dataDir, row)) return;
  }
  const code = moduleOf(signed, record);
  if (!code)
    throw new DeployError(
      "The LiveWorker module doesn't match this build's recorded hash.",
      "hash-mismatch",
      422,
    );
  await mkdir(join(dataDir, "builds"), { recursive: true });
  // A partial restore can leave a damaged .wbn. Replace it before the module makes the build runnable.
  const unusable = file && stampOf(bundle, file);
  const published = await publishBundle(bundle, signed, record, unusable).catch(writeError);
  if (published === false)
    throw new Error(`The file at builds/${hash}.wbn changed during upload. Send the bundle again.`);
  // A folder blocks downloads, but a build we already keep can still run the verified module.
  if (published === true || (known && file?.isDirectory())) {
    const module = codePath(dataDir, hash);
    if (!(await moduleMatches(module, record))) await writeAtomic(module, code);
  }
  if (published !== true) throw published;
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
