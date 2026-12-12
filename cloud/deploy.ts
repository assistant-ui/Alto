// Deploying an app's backend: the cloud runs the same checks the sandbox
// runs before it stores a bundle (src/lib/swbn/verify.ts), then reads the
// backend out of the verified bytes. Nothing reaches the Worker Loader that
// did not pass here.
import { labelForId, type VerifiedIdentity } from "../src/lib/swbn/identity";
import { parseSignedBundle } from "../src/lib/swbn/integrity";
import { readBundleFile, type BackendInfo, type ConnectionsInfo, type GithubInfo, type OpenWebInfo, type ServerInfo } from "../src/lib/swbn/manifest";
import { asRelease, compareReleases, parseVersion, type Release } from "../src/lib/swbn/release";
import { verifyBundle, VerifyError } from "../src/lib/swbn/verify";

/** A backend module is one bundled ES module; this is its cap. */
export const MAX_BACKEND_BYTES = 4 * 1024 * 1024;
/** The cap on a whole signed bundle the cloud stores (same as updates). */
export const MAX_BUNDLE_BYTES = 32 * 1024 * 1024;

/** What the registry keeps about the deployed version of an app. */
export interface Deployed {
  did: string;
  label: string;
  /** SHA-512 of the inner .wbn, hex: the bundle's id everywhere in the cloud. */
  bundleHash: string;
  /** Display version ("0" if none). */
  version: string;
  /** appos.build: what orders this app's bundles (src/lib/swbn/release.ts). */
  build?: number;
  /**
   * The highest release this instance ever ran (never goes down). Records
   * from before builds hold a bare version string; read with asRelease.
   */
  highest: Release | string;
  identity: VerifiedIdentity;
  /** appos.actors, if the app has LiveWorkers. */
  backend?: BackendInfo;
  /** appos.server, if the app has one: its module runs as the app's server Worker. */
  server?: ServerInfo & { codeHash: string };
  /** appos.update of this version: the feed the host reads for upgrades. */
  update?: string;
  /** appos.network: "none", the hosts listed, or "public" (any public host): cloud/egress.ts. */
  network: "none" | "public" | string[];
  /** appos.openWeb: its files' owners may open one to the open web, with this largest body (docs/backend.md, "Open to the web"). */
  openWeb?: OpenWebInfo;
  /** appos.mcp: each file serves MCP at its address + /mcp, the LiveWorker's onMcp (docs/backend.md, "MCP"). */
  mcp?: true;
  /** appos.storage: its files' owners may give a file more room for blobs (docs/backend.md, "More room for files"). */
  storage?: true;
  /** appos.home: the app has a home file (01-spec/01-app-files.md, "Home files"), its first class's. Kit 17; a build kept before reads as none. */
  home?: true;
  /** appos.embeddable: the pages of the app other apps may show inside theirs (appos.embed), by path (src/lib/embeds.ts). */
  embeddable?: string[];
  /** appos.connections: what the build uses through env.appos.connections (cloud/connections.ts, 01-spec/10-connections.md). */
  connections?: ConnectionsInfo;
  /** A build deployed before appos.connections kept its GitHub declaration here; read both with connectionsOf. */
  github?: GithubInfo;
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

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Verifies a signed bundle for deployment over `previous` (the deployed
 * version, if any): integrity block and every signature, appos.did ===
 * webBundleId, label(DID), the DID's current keys with the deployed keys
 * pinned (no takeover in the cloud), and a version not lower than the
 * highest deployed. The bundle must declare well-formed appos.actors or
 * appos.server whose main module exists.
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
    /** Keep a build without a backend too: Mint's (cloud/mint.ts), which the cloud keeps to serve by hash. */
    frontendOnly?: boolean;
  } = {},
): Promise<DeployResult> {
  if (bytes.length > MAX_BUNDLE_BYTES) throw new DeployError("The bundle is over 32 MB.", "too-big", 413);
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
    verified = await verifyBundle(bytes, label, {
      previous: previous?.identity,
      highest: previous?.highest,
      fetcher,
    });
  } catch (e) {
    const code = e instanceof VerifyError ? e.code : ((e as { code?: string }).code ?? "verify");
    throw new DeployError(e instanceof Error ? e.message : String(e), code, code === "rollback" ? 409 : 400);
  }
  const { manifest } = verified;
  if (manifest.backendError) throw new DeployError(manifest.backendError, "backend");
  if (!manifest.backend && !manifest.server && !frontendOnly) throw new DeployError("This app declares no appos.actors or appos.server.", "no-backend");
  const moduleText = (main: string) => {
    const file = readBundleFile(verified.inner, `/${main}`);
    if (!file) throw new DeployError(`The bundle has no ${main}.`, "backend");
    if (file.length > MAX_BACKEND_BYTES) throw new DeployError(`${main} is over 4 MB.`, "too-big", 413);
    try {
      return { file, text: new TextDecoder("utf-8", { fatal: true }).decode(file) };
    } catch {
      throw new DeployError(`${main} is not UTF-8 text.`, "backend");
    }
  };
  const liveWorkers = manifest.backend && moduleText(manifest.backend.main);
  const server = manifest.server && moduleText(manifest.server.main);
  const code = liveWorkers?.text ?? "";
  return {
    record: {
      did,
      label,
      bundleHash: verified.bundleHash,
      version: verified.version,
      ...(verified.build !== undefined ? { build: verified.build } : {}),
      highest: verified.highest,
      identity: verified.identity,
      ...(manifest.backend ? { backend: manifest.backend } : {}),
      ...(manifest.server && server ? { server: { ...manifest.server, codeHash: await sha256Hex(server.file) } } : {}),
      ...(manifest.update ? { update: manifest.update } : {}),
      ...(manifest.openWeb ? { openWeb: manifest.openWeb } : {}),
      ...(manifest.mcp ? { mcp: true as const } : {}),
      ...(manifest.storage ? { storage: true as const } : {}),
      ...(manifest.home ? { home: true as const } : {}),
      ...(manifest.embeddable ? { embeddable: manifest.embeddable } : {}),
      ...(manifest.connections ? { connections: manifest.connections } : {}),
      network: manifest.network ?? "none",
      codeHash: liveWorkers ? await sha256Hex(liveWorkers.file) : "",
      deployedAt: now,
    },
    code,
    ...(server ? { serverCode: server.text } : {}),
    swbn: bytes,
  };
}

/** A deployed record's own release. */
export const releaseOf = (d: Pick<Deployed, "version" | "build">): Release => ({ version: d.version, build: d.build });

/**
 * a < b by build (release.ts). Without builds, versions that don't parse
 * never compare lower, as before.
 */
export function releaseLess(a: Release | string | undefined, b: Release | string | undefined): boolean {
  const x = asRelease(a);
  const y = asRelease(b);
  if (x.build === undefined && y.build === undefined) {
    if (!parseVersion(x.version ?? "0") || !parseVersion(y.version ?? "0")) return false;
  }
  return compareReleases(x, y) < 0;
}
