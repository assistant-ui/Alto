// An app's CLI at its files' addresses (docs/cli.md): `<address>/cli.tgz`, the npm package with the address written
// into it, and `<address>/cli.json`, what it is. Public, and decided by the URL alone: the address's extension picks
// the App Store app (its catalog entry's `extension`, which its newest build's manifest must match), and that build's
// `appos.cli` is read out of its signed bundle. No file is looked up, so the answer says nothing about whether one is
// there (as the 401 and the resource metadata, docs/oauth.md).
import { parseResourcePath } from "../cloud/oauth";
import { innerBundle } from "../src/lib/swbn/integrity";
import { EXTENSION_RE, readBundleFile, readManifest } from "../src/lib/swbn/manifest";
import { MAX_CLI_BYTES, TarballError, gunzip, gzip, readPackage, withFile, type PackageInfo } from "../src/lib/npm-tarball";

/** The names appOS answers right under such an address. */
export const CLI_FILES = ["cli.tgz", "cli.json"] as const;
export type CliFile = (typeof CLI_FILES)[number];

/** The file the CLI reads its address from, written into its package folder. */
export const ADDRESS_FILE = "appos-file.json";

/** How long a worker keeps what it read of the catalog and a bundle: a new store build is served within this. */
const KEEP_MS = 60_000;

export interface CliPath {
  /** The address's path, each segment encoded as the cloud encodes it. */
  address: string;
  /** The address's extension, lowercase: it picks the app. */
  extension: string;
  file: CliFile;
}

/** `/<handle>/<folders>/<name>.<ext>/cli.tgz` (or `cli.json`); undefined for any other path. */
export function parseCliPath(pathname: string): CliPath | undefined {
  const file = CLI_FILES.find((f) => pathname.endsWith(`/${f}`));
  if (!file) return undefined;
  const address = parseResourcePath(pathname.slice(0, -(file.length + 1)), "");
  if (!address) return undefined;
  const extension = /\.([^.]+)$/.exec(address.segments.at(-1)!)?.[1]?.toLowerCase();
  if (!extension || !EXTENSION_RE.test(extension)) return undefined;
  return { address: address.url, extension, file };
}

export interface Assets {
  fetch(request: Request): Promise<Response>;
}

type CatalogApp = { id: string; bundle: string; extension?: string };
type Cli = { app: string; tar: Uint8Array; info: PackageInfo } | { error: string; status: number };

let catalog: { at: number; apps: CatalogApp[] } | undefined;
const clis = new Map<string, { at: number; cli: Cli }>();

/** Forgets what was read (tests). */
export function forgetCliCache() {
  catalog = undefined;
  clis.clear();
}

async function asset(assets: Assets, origin: string, path: string): Promise<Response | undefined> {
  const res = await assets.fetch(new Request(new URL(path, origin)));
  // A missing file falls back to the SPA's index.html: that is not a catalog or a bundle.
  return res.ok && !(res.headers.get("content-type") ?? "").startsWith("text/html") ? res : undefined;
}

async function catalogApps(assets: Assets, origin: string, now: number): Promise<CatalogApp[]> {
  if (catalog && now - catalog.at < KEEP_MS) return catalog.apps;
  const res = await asset(assets, origin, "/apps/catalog.json");
  const raw = ((await res?.json().catch(() => null)) as { apps?: unknown } | null)?.apps;
  const apps = (Array.isArray(raw) ? raw : []).filter(
    (a): a is CatalogApp => !!a && typeof a.id === "string" && typeof a.bundle === "string" && !a.bundle.includes("..") && (a.extension === undefined || typeof a.extension === "string"),
  );
  catalog = { at: now, apps };
  return apps;
}

/** The app's CLI from its newest store build: its package, unpacked once per KEEP_MS. */
async function cliOf(assets: Assets, origin: string, app: CatalogApp, extension: string, now: number): Promise<Cli> {
  const kept = clis.get(app.bundle);
  if (kept && now - kept.at < KEEP_MS) return kept.cli;
  const cli = await readCli(assets, origin, app, extension);
  clis.set(app.bundle, { at: now, cli });
  return cli;
}

const noCli = { error: "no-cli", status: 404 };

async function readCli(assets: Assets, origin: string, app: CatalogApp, extension: string): Promise<Cli> {
  const res = await asset(assets, origin, `/apps/${app.bundle}`);
  if (!res) return noCli;
  let wbn: Uint8Array;
  try {
    wbn = innerBundle(new Uint8Array(await res.arrayBuffer()));
  } catch {
    return noCli;
  }
  const manifest = readManifest(wbn);
  if (manifest.extension !== extension || !manifest.cli || (manifest.did !== undefined && manifest.did !== app.id)) return noCli;
  const tgz = readBundleFile(wbn, `/${manifest.cli}`);
  if (!tgz || tgz.byteLength > MAX_CLI_BYTES) return noCli;
  try {
    const tar = await gunzip(tgz);
    return { app: app.id, tar, info: readPackage(tar) };
  } catch (e) {
    if (e instanceof TarballError) return { error: "bad-cli", status: 500 };
    throw e;
  }
}

const headers = (type: string, extra: Record<string, string> = {}) => ({
  "Content-Type": type,
  // A new store build is the release: always checked again.
  "Cache-Control": "no-cache",
  "Access-Control-Allow-Origin": "*",
  ...extra,
});

/**
 * The answer at `<address>/cli.tgz` or `<address>/cli.json`, or null when appOS has nothing there: the path isn't
 * one, or no App Store app has the address's extension. Then the address is reached as before.
 */
export async function cliAnswer(request: Request, assets: Assets, now = Date.now()): Promise<Response | null> {
  const url = new URL(request.url);
  const path = parseCliPath(url.pathname);
  if (!path) return null;
  const app = (await catalogApps(assets, url.origin, now)).find((a) => a.extension === path.extension);
  if (!app) return null;
  const head = request.method === "HEAD";
  if (request.method !== "GET" && !head) {
    return Response.json({ error: "method" }, { status: 405, headers: { Allow: "GET, HEAD", "Cache-Control": "no-store" } });
  }
  const cli = await cliOf(assets, url.origin, app, path.extension, now);
  if ("error" in cli) {
    const message = cli.error === "no-cli" ? "This app has no CLI." : "This app's CLI isn't a valid npm package.";
    return Response.json({ error: cli.error, message }, { status: cli.status, headers: { "Cache-Control": "no-cache" } });
  }
  const address = `${url.origin}${path.address}`;
  const tarball = `${address}/cli.tgz`;
  if (path.file === "cli.json") {
    const body = JSON.stringify({ name: cli.info.name, version: cli.info.version, bin: cli.info.bin, address, tarball });
    return new Response(head ? null : body, { headers: headers("application/json") });
  }
  const baked = new TextEncoder().encode(`${JSON.stringify({ address, app: cli.app }, null, 2)}\n`);
  const body = await gzip(withFile(cli.tar, cli.info.top, ADDRESS_FILE, baked));
  const filename = `${cli.info.name.replace(/^@[^/]+\//, "")}-${cli.info.version}.tgz`;
  return new Response(head ? null : (body as BodyInit), {
    headers: headers("application/gzip", { "Content-Disposition": `attachment; filename="${filename}"`, "Content-Length": String(body.byteLength) }),
  });
}
