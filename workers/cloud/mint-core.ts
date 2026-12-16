// Mint's rules (AUI-844): your own app store, a deployments cloud for appOS apps. No Workers imports;
// workers/cloud/mint.ts is the Durable Object that keeps a store.
//
// One app is one identity from its first deploy to production: did:web:<Mint's host>:mint:<store>:<app>. Mint holds
// the app's Ed25519 signing key (made inside its Durable Object, never sent anywhere) and serves its DID document, so
// the author never handles a key. Every deploy is the same app at another build:
//
//   deploy    the author's .wbn (or a .swbn they signed themselves: only its contents count) with its manifest
//             restamped: appos.did the app's, appos.build the store's next, appos.update the app's production feed.
//             Mint signs it, the cloud's AppStore verifies and keeps it, and it has its own link that opens it in appOS
//             (an install link to the build by hash: the hash is the secret).
//   promote   the production feed lists that build; every installed copy takes it on its next update check.
//   rollback  promoting an older build: appOS never installs a lower build than one it ran, so Mint restamps the older
//             build's contents as a new, higher build ("rollback of …") and promotes that.
//   unlist    the store's catalog drops the app and its feed lists nothing, so nobody new gets it. Its key and DID
//             document stay: installed copies keep running and verifying, on the build they have.
//   relist    the catalog and the feed offer it again, at production as it is then.
import { BundleBuilder, Bundle } from "wbn";
import { mintDid, SLUG } from "./mint-did";
import { chunkTable, CHUNKS_PREFIX } from "../dashboard/src/lib/swbn/chunks";
import { toMultikey } from "../dashboard/src/lib/swbn/keys";
import { manifestPath } from "../dashboard/src/lib/swbn/manifest";
import { pathOfUrl } from "../dashboard/src/lib/swbn/wbn";

/** A deployment's id: d_ and 20 base32 characters (100 random bits). */
export const DEPLOYMENT_ID = /^d_[a-z2-7]{20}$/;
/** The biggest build Mint takes: the cloud's bundle cap, less room for the integrity block. */
export const MAX_DEPLOY_BYTES = 30 * 1024 * 1024;
/** The note on a deployment (a commit message, "first try"). */
export const MAX_NOTE = 200;

/**
 * appOS's name and its maker's, and the marks only appOS gives, on the publisher line (workers/dashboard/src/lib/apps.ts
 * publisherLabel): no store name is one of them or has one as a part, whatever its hyphens (app-os-team, aui-apps).
 */
const BRANDS = ["appos", "assistantui", "aui", "official", "verified"];
/** Store names nobody claims, as they are: words that read as the platform's own. A store that has one keeps it. */
const RESERVED_STORES = new Set([
  "mint", "store", "apps", "app", "system", "admin", "root", "staff", "team", "support", "help", "security", "settings",
  "api", "www",
]);

/**
 * Whether `slug` reads as a brand: with its hyphens dropped it holds one anywhere (apposteam, myappos, app-os-team).
 * A brand short enough to sit inside ordinary words (aui: gaius, sauid) counts only as a run of whole hyphen-separated
 * parts (aui-apps).
 */
function brandIn(slug: string): boolean {
  const joined = slug.replaceAll("-", "");
  if (BRANDS.some((b) => b.length > 3 && joined.includes(b))) return true;
  const parts = slug.split("-");
  for (let i = 0; i < parts.length; i++) {
    let run = "";
    for (let j = i; j < parts.length; j++) if (BRANDS.includes((run += parts[j]))) return true;
  }
  return false;
}

/** Refuses a store name kept back (RESERVED_STORES), or one made of appOS's name (BRANDS). */
export function checkClaimable(slug: string): void {
  if (RESERVED_STORES.has(slug) || brandIn(slug.toLowerCase())) {
    throw new MintError("reserved", `The store name ${slug} is kept for appOS.`, 409);
  }
}

export function checkSlug(kind: "store" | "app", v: unknown): string {
  if (typeof v !== "string" || !SLUG.test(v)) {
    throw new MintError("bad-name", `A ${kind} name is 1 to 32 lowercase letters, digits or hyphens, starting with a letter and not ending with a hyphen (my-app), not ${JSON.stringify(v)}.`);
  }
  return v;
}

export class MintError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Where a store's things live, from Mint's origin (https://appos.assistant-ui.workers.dev). */
export function mintUrls(origin: string, store: string, app: string) {
  const host = new URL(origin).host;
  const base = `${origin}/mint/${store}/${app}`;
  return {
    did: mintDid(host, store, app),
    feed: `${base}/updates.json`,
  };
}

/** The store's catalog, the App Store's format (workers/dashboard/src/lib/catalog.ts): its apps in production. */
export const catalogUrl = (origin: string, store: string) => `${origin}/mint/${store}/catalog.json`;


/** The link that opens a build in appOS: an install link (workers/dashboard/src/pages/Dashboard.tsx, ?install=). */
export const openLink = (page: string, bundle: string) => `${page}/?install=${encodeURIComponent(bundle)}`;

/** A Mint path on its origin: /mint/<store>/<app>/did.json and the rest. */
export function parseMintPath(pathname: string): { store: string; app?: string; file: string } | undefined {
  const m = /^\/mint\/([^/]+)\/(?:([^/]+)\/)?(did\.json|updates\.json|catalog\.json)$/.exec(pathname);
  if (!m || !SLUG.test(m[1]!) || (m[2] !== undefined && !SLUG.test(m[2]))) return undefined;
  if ((m[3] === "catalog.json") !== (m[2] === undefined)) return undefined;
  return { store: m[1]!, ...(m[2] ? { app: m[2] } : {}), file: m[3]! };
}

/** The DID document: the one key Mint holds for the app, and its production feed. */
export function didDocument(did: string, publicRaw: Uint8Array, feed: string) {
  const vm = `${did}#mint`;
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod: [{ id: vm, type: "Multikey", controller: did, publicKeyMultibase: toMultikey({ type: "ed25519", raw: publicRaw }) }],
    assertionMethod: [vm],
    service: [{ id: `${did}#updates`, type: "AppOSUpdates", serviceEndpoint: feed }],
  };
}

export function newDeploymentId(): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const bytes = crypto.getRandomValues(new Uint8Array(20));
  return `d_${[...bytes].map((b) => alphabet[b & 31]).join("")}`;
}

/** What restamp read from the author's manifest. */
interface Stamped {
  wbn: Uint8Array;
  name: string;
  version: string;
  description?: string;
  /** The DID the author's own manifest named, when it named another one (their local key's). */
  replacedDid?: string;
}

/**
 * The bundle with its manifest restamped as this app's build `build`: appos.did, appos.build and appos.update set,
 * appos.channels dropped (Mint's feed is the app's one channel for now), appos.minimumBuild dropped, version kept (0.0.<build> when it has none).
 * Every other file is copied as it is. Refuses a bundle without a manifest or an index page.
 */
export function restamp(wbn: Uint8Array, stamp: { did: string; build: number; feed: string }): Stamped {
  let bundle: Bundle;
  try {
    bundle = new Bundle(wbn);
  } catch {
    throw new MintError("not-a-bundle", "That isn't a Web Bundle (.wbn) or a signed one (.swbn).");
  }
  const urls = bundle.urls;
  const byPath = new Map(urls.map((u) => [pathOfUrl(u), u]));
  const text = (path: string) => {
    const url = byPath.get(path);
    if (!url) return undefined;
    const res = bundle.getResponse(url);
    return res.status === 200 ? new TextDecoder().decode(res.body) : undefined;
  };
  const primary = pathOfUrl(bundle.primaryURL ?? "/");
  const html = text(primary) ?? text("/index.html");
  if (html === undefined) throw new MintError("no-index", "The bundle has no index page.");
  const manifestAt = manifestPath(html, primary);
  const manifestText = manifestAt && text(manifestAt);
  let manifest: Record<string, unknown> | undefined;
  try {
    const m = manifestText && JSON.parse(manifestText);
    if (m && typeof m === "object" && !Array.isArray(m)) manifest = m;
  } catch {
    // Not JSON.
  }
  if (!manifestAt || !manifest) throw new MintError("no-manifest", 'The bundle has no app manifest: the file its index page links (<link rel="manifest">).');
  const name = typeof manifest.name === "string" && manifest.name.trim() ? manifest.name.trim().slice(0, 60) : undefined;
  if (!name) throw new MintError("no-name", "The app's manifest needs a name.");
  const appos = manifest.appos && typeof manifest.appos === "object" && !Array.isArray(manifest.appos) ? { ...(manifest.appos as Record<string, unknown>) } : {};
  const replacedDid = typeof appos.did === "string" && appos.did !== stamp.did ? appos.did : undefined;
  appos.did = stamp.did;
  appos.build = stamp.build;
  appos.update = stamp.feed;
  delete appos.channels;
  // The author's floor counts in the author's builds, not Mint's: Mint rolls back by restamping (promotion).
  delete appos.minimumBuild;
  const version = typeof manifest.version === "string" && manifest.version.trim() ? manifest.version.trim().slice(0, 40) : `0.0.${stamp.build}`;
  const out = { ...manifest, version, appos };
  const body = new TextEncoder().encode(`${JSON.stringify(out, null, 2)}\n`);

  const builder = new BundleBuilder(bundle.version);
  const manifestUrl = byPath.get(manifestAt)!;
  const chunksUrl = byPath.get(CHUNKS_PREFIX + manifestAt);
  for (const url of urls) {
    const res = bundle.getResponse(url);
    if (url === manifestUrl) builder.addExchange(url, res.status, res.headers, body);
    else if (url === chunksUrl) builder.addExchange(url, res.status, res.headers, chunkTable(body));
    else builder.addExchange(url, res.status, res.headers, res.body);
  }
  if (bundle.primaryURL) builder.setPrimaryURL(bundle.primaryURL);
  const description = typeof manifest.description === "string" ? manifest.description.replace(/\s+/g, " ").trim().slice(0, 200) : undefined;
  return { wbn: builder.createBundle(), name, version, ...(description ? { description } : {}), ...(replacedDid ? { replacedDid } : {}) };
}

/** A deployment as Mint lists it. */
export interface Deployment {
  id: string;
  app: string;
  build: number;
  version: string;
  /** SHA-512 of the signed bundle's contents, hex: the cloud's id for it. */
  hash: string;
  created: number;
  /** The accounts user who deployed (or promoted, for a rollback). */
  by: string;
  note?: string;
  /** A rollback's: the deployment whose contents it carries. */
  rollbackOf?: string;
}

export interface Promotion {
  deployment: string;
  build: number;
  at: number;
  by: string;
}

/**
 * What promoting `target` takes: "as-is" when its build is above every build production ever listed (installed copies
 * take it), "restamp" when it isn't (a rollback: they'd refuse a lower build), "current" when it is production now.
 */
export function promotionKind(target: Deployment, history: Promotion[]): "as-is" | "restamp" | "current" {
  if (history[0]?.deployment === target.id) return "current";
  const highest = Math.max(0, ...history.map((p) => p.build));
  return target.build > highest ? "as-is" : "restamp";
}
