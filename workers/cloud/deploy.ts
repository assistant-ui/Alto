// Deploying an app's backend: the cloud runs the same checks the sandbox
// runs before it stores a bundle (workers/dashboard/src/lib/swbn/verify.ts), then reads the
// backend out of the verified bytes. Nothing reaches the Worker Loader that
// did not pass here.
import { sha256Hex } from "../dashboard/src/lib/swbn/digest";
import { allowedKeys, checkIdentity, labelForId, parseDid, type VerifiedIdentity } from "../dashboard/src/lib/swbn/identity";
import { parseSignedBundle, verifyOne } from "../dashboard/src/lib/swbn/integrity";
import { parseKey } from "../dashboard/src/lib/swbn/keys";
import { manifestInfo, type Api, type BackendInfo, type Heritage, type ConnectionsInfo, type OpenWebInfo, type ServerInfo } from "../dashboard/src/lib/swbn/manifest";
import type { RoleName } from "../dashboard/src/lib/roles";
import { BundleRangeError, checkAllFiles, RangeBundle, rangeManifest, readHead, truncated, verifyHead, type RangeHead, type RangeSource } from "../dashboard/src/lib/swbn/range";
import { hex } from "../dashboard/src/lib/swbn/digest";
import { asRelease, compareReleases, type Release } from "../dashboard/src/lib/swbn/release";
import { verifyBundle, verifyRangeHead, VerifyError, type VerifiedBundle } from "../dashboard/src/lib/swbn/verify";
import { pathOfUrl, readWbn } from "../dashboard/src/lib/swbn/wbn";
import { BUNDLE_MAX_BYTES } from "../dashboard/src/lib/swbn/updates";

/** A backend module is one bundled ES module; this is its cap. */
const MAX_BACKEND_BYTES = 4 * 1024 * 1024;
/**
 * The cap on a signed bundle sent in parts (verifyDeployRange): it is never held whole, so this is only what a store
 * is willing to keep of one build.
 */
export const MAX_PARTS_BUNDLE_BYTES = 2 * 1024 * 1024 * 1024;
/** One part of a bundle sent in parts: every part but the last is exactly this. */
export const BUNDLE_PART_BYTES = 16 * 1024 * 1024;

/** What the registry keeps about the deployed version of an app. */
export interface Deployed {
  did: string;
  label: string;
  /** The bundle's hash, hex (verify.ts bundleHash): its id everywhere in the cloud. */
  bundleHash: string;
  /** Display version ("0" if none). */
  version: string;
  /** appos.build: what orders this app's bundles (workers/dashboard/src/lib/swbn/release.ts). */
  build?: number;
  /** appos.minimumBuild: no server below it runs once this build is stored (AppStore.serverCode). */
  minimumBuild?: number;
  /** The highest release this instance ever ran (never goes down). */
  highest: Release;
  identity: VerifiedIdentity;
  /** appos.actors, if the app has LiveWorkers. */
  backend?: BackendInfo;
  /** appos.server, if the app has one: its module runs as the app's server Worker. */
  server?: ServerInfo & { codeHash: string };
  /** appos.update of this version: the feed the host reads for upgrades. */
  update?: string;
  /** appos.heritage: the apps this one says it was forked from. Credit only; a file's fork into it also asks its owner (AppRunner #forkCall). */
  heritage?: Heritage[];
  /** appos.network: the hosts listed, or "public" (any public host): workers/cloud/egress.ts. */
  network: "public" | string[];
  /**
   * appos.apis: the appOS APIs the build may use (workers/dashboard/src/lib/swbn/manifest.ts APIS); its server's model
   * calls are refused without "ai" (Gateway). Absent for a manifest without the field, and for a build kept before it:
   * every API.
   */
  apis?: Api[];
  /** appos.openWeb: its files' owners may open one to the open web, with this largest body. */
  openWeb?: OpenWebInfo;
  /** appos.mcp: each file serves MCP at its address + /mcp, the LiveWorker's onMcp. */
  mcp?: true;
  /** appos.storage: its files' owners may give a file more room for blobs. */
  storage?: true;
  /** appos.home: the app has a home file (apps/examples/gallery/docs/01-spec/01-app-files.md, "Home files"), its first class's. Kit 17; a build kept before reads as none. */
  home?: true;
  /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path (workers/dashboard/src/lib/embeds.ts). */
  embeddable?: string[];
  /** appos.connections: what the build uses through env.appos.connections (workers/cloud/connections.ts, apps/examples/gallery/docs/01-spec/10-connections.md). */
  connections?: ConnectionsInfo;
  /** appos.roles: the OS roles the build can fill (workers/dashboard/src/lib/roles.ts). */
  roles?: RoleName[];
  /** SHA-256 of the LiveWorkers' module text, hex; checked again before it runs ("" without LiveWorkers). */
  codeHash: string;
  deployedAt: number;
}

export interface DeployResult {
  record: Deployed;
  /** The LiveWorkers' module ("" without LiveWorkers). */
  code: string;
  /** appos.server's module, if any. */
  serverCode?: string;
  /** The .swbn as uploaded, for serving by hash. */
  swbn: Uint8Array;
}

export class DeployError extends Error {
  constructor(
    message: string,
    readonly code = "deploy",
    readonly status = 400,
  ) {
    super(message);
  }
}


/**
 * Verifies a signed bundle for deployment: integrity block and every
 * signature, appos.did === webBundleId, label(DID) and the DID's current
 * keys. The bundle must declare well-formed appos.actors or appos.server
 * whose main module exists (unless `frontendOnly`).
 *
 * With `previous` (a personal host's one deployed build, through
 * packages/host-kit) the version may not be lower than the highest deployed. The cloud's AppStore passes none:
 * it keeps every build of a DID by hash, so the DID's keys now decide, and
 * a LiveWorker moves to a build only when the DID lists a key that signed
 * it and its release is higher (AppRunner #upgradeTo).
 */
export async function verifyDeploy(
  bytes: Uint8Array,
  previous: Deployed | undefined,
  {
    fetcher,
    now = Date.now(),
    frontendOnly = false,
  }: {
    fetcher?: (url: string) => Promise<Response>;
    now?: number;
    /** Keep a build without a backend too: Mint's (workers/cloud/mint.ts), which the cloud keeps to serve by hash. */
    frontendOnly?: boolean;
  } = {},
): Promise<DeployResult> {
  if (bytes.length > BUNDLE_MAX_BYTES) throw new DeployError("The bundle is over 32 MB: send it in parts.", "too-big", 413);
  let did: string;
  try {
    did = parseSignedBundle(bytes).webBundleId;
  } catch (e) {
    throw new DeployError(e instanceof Error ? e.message : String(e), "unsigned");
  }
  if (previous && previous.did !== did) throw new DeployError(`This bundle is ${did}, not ${previous.did}.`, "wrong-app");
  let label: string;
  try {
    label = await labelForId(did);
  } catch {
    throw new DeployError(`"${did}" is not a supported DID.`, "identity");
  }
  let verified;
  try {
    verified = await verifyBundle(bytes, {
      highest: previous?.highest,
      fetcher,
    });
  } catch (e) {
    const code = e instanceof VerifyError ? e.code : ((e as { code?: string }).code ?? "verify");
    throw new DeployError(e instanceof Error ? e.message : String(e), code, code === "rollback" ? 409 : 400);
  }
  // One read of the .wbn for every file the record needs.
  const { byPath } = readWbn(verified.inner);
  const file = (main: string) => {
    const res = byPath.get(pathOfUrl(`/${main}`));
    return res?.status === 200 ? res.body : undefined;
  };
  return { ...(await deployed(did, label, verified, async (main) => file(main)?.length, async (main) => file(main)!, now, frontendOnly)), swbn: bytes };
}

/** A big file's SHA-512 from byte `from` on, read as a stream: how a store hashes a bundle it never holds whole. */
type HashFrom = (from: number) => Promise<Uint8Array>;

/**
 * verifyDeploy for a bundle a store holds but never reads whole (one sent in parts): the same checks, by ranges. An
 * appOS bundle's files are each read and checked against its head's hashes (checkAllFiles). A .swbn's integrity block
 * must carry the signed file list (workers/dashboard/src/lib/swbn/range.ts), whose signatures cover the .wbn's SHA-512:
 * `hash` reads the stored bytes after the block once, as a stream, and they must hash to it, so what is stored is
 * byte for byte what was signed. The manifest and the backend's modules are then read by range, each checked against
 * the list.
 */
export async function verifyDeployRange(
  source: RangeSource,
  hash: HashFrom,
  { fetcher, frontendOnly = false }: { fetcher?: (url: string) => Promise<Response>; frontendOnly?: boolean } = {},
): Promise<Omit<DeployResult, "swbn">> {
  const now = Date.now();
  const { head, did, label } = await deployHead(source);
  const bundle = new RangeBundle(source, head);
  let verified;
  try {
    verified = await verifyRangeHead(head, manifestInfo(await rangeManifest(bundle)), { fetcher });
  } catch (e) {
    const code = e instanceof VerifyError || e instanceof BundleRangeError ? e.code : ((e as { code?: string }).code ?? "verify");
    throw new DeployError(e instanceof Error ? e.message : String(e), code);
  }
  // What is stored must be byte for byte what was signed: a .swbn's .wbn hashes to the SHA-512 its signatures cover, and
  // each of an appOS bundle's files to the hash its head lists.
  if (head.signed.app) {
    await checkAllFiles(source, head).catch((e) => {
      throw new DeployError(e instanceof Error ? e.message : String(e), "verify");
    });
  } else if (hex(await hash(head.base)) !== verified.bundleHash) throw new DeployError("These bytes are not the bundle its signature covers.", "verify");
  const entry = (main: string) => {
    const e = head.list.files.get(`/${main}`);
    return e?.status === 200 ? e : undefined;
  };
  return deployed(did, label, verified, async (main) => entry(main)?.length, (main) => bundle.file(entry(main)!), now, frontendOnly);
}

/** A bundle's head read by ranges, with the DID it is signed as and that DID's label. Signatures are not checked here. */
async function deployHead(source: RangeSource): Promise<{ head: RangeHead; did: string; label: string }> {
  let head: RangeHead;
  try {
    head = await readHead(source);
  } catch (e) {
    // "short-head": the bytes end inside the integrity block (a sender of first bytes sends more).
    const code = e instanceof BundleRangeError && e.code === "no-list" ? "no-list" : truncated(e) ? "short-head" : "unsigned";
    throw new DeployError(e instanceof Error ? e.message : String(e), code);
  }
  const did = head.signed.webBundleId;
  try {
    return { head, did, label: await labelForId(did) };
  } catch {
    throw new DeployError(`"${did}" is not a supported DID.`, "identity");
  }
}

/**
 * What a store checks before it takes a bundle's parts, from its first bytes: the head is signed by a key its DID
 * lists now. That is the upload's credential: without it nobody starts one. Answers the DID, the .wbn's hash and
 * the build the signed list names.
 *
 * A signed head is public once its build is, so where no sign-in stands behind the upload the sender also proves it
 * holds a key now: `proof`, a signature made for this upload (partsProof's text) by a key the DID lists. Anyone can
 * add a signature of their own to a head, so the head's signers don't count here: only the DID's keys.
 */
export async function verifyPartsHead(
  source: RangeSource,
  fetcher?: (url: string) => Promise<Response>,
  proof?: { texts: (hash: string) => string[]; signature: Uint8Array },
): Promise<{ did: string; hash: string; build?: number }> {
  const { head, did } = await deployHead(source);
  let keys: string[];
  try {
    ({ keys } = await checkIdentity(did, await verifyHead(head), { fetcher }));
  } catch (e) {
    throw new DeployError(e instanceof Error ? e.message : String(e), (e as { code?: string }).code ?? "verify");
  }
  if (proof) {
    let held = false;
    for (const text of proof.texts(hex(head.list.hash))) if ((held = await signedByOne(keys, text, proof.signature))) break;
    if (!held) throw new DeployError(`Sign the upload with a key ${did} lists (pnpm app publish does).`, "no-proof", 403);
  }
  return { did, hash: hex(head.list.hash), build: head.list.build };
}

/**
 * Whether `signature` over `text` is by a key the DID's document lists now: asked of the publisher, never a cached
 * list. The App Store's credential where no sign-in stands behind a request (partsProof): a signed bundle is public
 * once its build is, so holding one proves nothing.
 */
export async function signedByDid(did: string, text: string, signature: Uint8Array, fetcher?: (url: string) => Promise<Response>): Promise<boolean> {
  const id = parseDid(did);
  if (!id || !signature.length) return false;
  const { keys, reached } = await allowedKeys(id, fetcher);
  return reached && signedByOne(keys, text, signature);
}

/** Whether `signature` over `text` is by one of `keys`. */
async function signedByOne(keys: string[], text: string, signature: Uint8Array): Promise<boolean> {
  const data = new TextEncoder().encode(text);
  for (const k of keys) {
    const key = parseKey(k);
    if (key && (await verifyOne(key, signature, data))) return true;
  }
  return false;
}

/** The record and modules of a verified bundle: `size` and `read` answer for a module by its path in the bundle. */
async function deployed(
  did: string,
  label: string,
  verified: Omit<VerifiedBundle, "inner">,
  size: (main: string) => Promise<number | undefined>,
  read: (main: string) => Promise<Uint8Array>,
  now: number,
  frontendOnly: boolean,
): Promise<Omit<DeployResult, "swbn">> {
  const { manifest } = verified;
  if (manifest.backendError) throw new DeployError(manifest.backendError, "backend");
  if (!manifest.backend && !manifest.server && !frontendOnly) throw new DeployError("This app declares no appos.actors or appos.server.", "no-backend");
  const moduleText = async (main: string) => {
    const length = await size(main);
    if (length === undefined) throw new DeployError(`The bundle has no ${main}.`, "backend");
    if (length > MAX_BACKEND_BYTES) throw new DeployError(`${main} is over 4 MB.`, "too-big", 413);
    const file = await read(main);
    try {
      return { file, text: new TextDecoder("utf-8", { fatal: true }).decode(file) };
    } catch {
      throw new DeployError(`${main} is not UTF-8 text.`, "backend");
    }
  };
  const liveWorkers = manifest.backend && (await moduleText(manifest.backend.main));
  const server = manifest.server && (await moduleText(manifest.server.main));
  const code = liveWorkers?.text ?? "";
  return {
    record: {
      did,
      label,
      bundleHash: verified.bundleHash,
      ...verified.release,
      ...(manifest.minimumBuild !== undefined ? { minimumBuild: manifest.minimumBuild } : {}),
      highest: verified.highest,
      identity: verified.identity,
      ...(manifest.backend ? { backend: manifest.backend } : {}),
      ...(manifest.server && server ? { server: { ...manifest.server, codeHash: await sha256Hex(server.file) } } : {}),
      ...(manifest.update ? { update: manifest.update } : {}),
      ...(manifest.heritage ? { heritage: manifest.heritage } : {}),
      ...(manifest.openWeb ? { openWeb: manifest.openWeb } : {}),
      ...(manifest.mcp ? { mcp: true as const } : {}),
      ...(manifest.storage ? { storage: true as const } : {}),
      ...(manifest.home ? { home: true as const } : {}),
      ...(manifest.embeddable ? { embeddable: manifest.embeddable } : {}),
      ...(manifest.connections ? { connections: manifest.connections } : {}),
      ...(manifest.roles ? { roles: manifest.roles } : {}),
      network: manifest.network ?? [],
      ...(manifest.apis ? { apis: manifest.apis } : {}),
      codeHash: liveWorkers ? await sha256Hex(liveWorkers.file) : "",
      deployedAt: now,
    },
    code,
    ...(server ? { serverCode: server.text } : {}),
  };
}

/** A stored record as read: one kept before appos.network lost "none" may hold it, which lists no host. */
export const storedDeployed = (record: Deployed): Deployed =>
  (record.network as unknown) === "none" ? { ...record, network: [] } : record;

/** A deployed record's own release. */
export const releaseOf = (d: Pick<Deployed, "version" | "build">): Release => ({ version: d.version, build: d.build });

/** a < b by build (release.ts); a record kept from before builds (a bare version string among them) reads as build 0. */
export const releaseLess = (a: Release | undefined, b: Release | undefined): boolean => compareReleases(asRelease(a), asRelease(b)) < 0;
