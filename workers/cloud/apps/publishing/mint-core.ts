// Mint's rules (AUI-844): your own app store, a deployments cloud for Alto apps. No Workers imports;
// MintStore is the Durable Object that keeps a store.
//
// One app is one identity from its first deploy to production: did:web:<name>.alto.town:apps:<app>, under its person's
// public name (town-did.ts), or, in a store from before Dec 22, 2026, did:web:<Mint's host>:mint:<store>:<app>. Mint holds
// the app's P-384 signing key (made inside its Durable Object, never sent anywhere) and serves its DID document, so
// the author never handles a key. Every deploy is the same app at another build:
//
//   deploy    the author's .wbn (signed or not: only its contents count) with its manifest
//             restamped: alto.did the app's, alto.build the store's next, alto.update the app's production feed.
//             Mint signs it, the cloud's AppStore verifies and keeps it, and it has its own link that opens it in Alto
//             (an install link to the build by hash: the hash is the secret).
//   promote   the production feed lists that build; every installed copy takes it on its next update check.
//   rollback  promoting an older build: Alto never installs a lower build than one it ran, so Mint restamps the older
//             build's contents as a new, higher build ("rollback of …") and promotes that.
//   unlist    the store's catalog drops the app and its feed lists nothing, so nobody new gets it. Its key and DID
//             document stay: installed copies keep running and verifying, on the build they have.
//   relist    the catalog and the feed offer it again, at production as it is then.
import { cut } from "../../../../packages/protocol/src/cut";
import { BundleBuilder, Bundle } from "wbn";
import { mintDid, SLUG } from "./mint-did";
import { toMultikey, type PublicKey } from "../../../../packages/app-bundle/src/swbn/keys";
import { publicHeritage } from "../../../dashboard/src/apps/install/heritage";
import { manifestPath } from "../../../../packages/app-bundle/src/swbn/manifest";
import { pathOfUrl } from "../../../../packages/app-bundle/src/swbn/wbn";
import { platformFields, UPDATES_TYPE, withPlatformFields } from "../../../../packages/app-bundle/src/swbn/platform-key.ts";

/** A deployment's id: d_ and 20 base32 characters (100 random bits). */
export const DEPLOYMENT_ID = /^d_[a-z2-7]{20}$/;
/** The biggest build Mint takes: the cloud's bundle cap, less room for the signature. */
export const MAX_DEPLOY_BYTES = 30 * 1024 * 1024;
/** The note on a deployment (a commit message, "first try"). */
export const MAX_NOTE = 200;

/** Builds one person may have Mint sign in a day, and the apps they may have, taken off ones too: a script's flood stops here. */
export const MAX_DEPLOYS_A_DAY = 50;
export const MAX_APPS = 100;

/** A Mint name for an app from its own, "my-canvas" for "My Canvas", that `taken` doesn't have: "my-canvas-2" then. */
export function appSlug(name: string, taken: (slug: string) => boolean): string {
  const plain = name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  // No Latin letter or digit in it: "app". One that starts with a digit: "app-2048".
  const base = (/^[a-z]/.test(plain) ? plain : `app-${plain}`).slice(0, 28).replace(/-+$/, "");
  for (let n = 1; ; n++) {
    const slug = n === 1 ? base : `${base}-${n}`;
    if (!taken(slug)) return slug;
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
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

/** Where the things of a store from before alto.town live, from Mint's origin (https://appos.assistant-ui.workers.dev). */
export function mintUrls(origin: string, store: string, app: string) {
  const host = new URL(origin).host;
  const base = `${origin}/mint/${store}/${app}`;
  return {
    did: mintDid(host, store, app),
    feed: `${base}/updates.json`,
  };
}

/** The store's catalog, the App Store's format (workers/dashboard/src/apps/catalog/catalog.ts): its apps in production. */
export const catalogUrl = (origin: string, store: string) => `${origin}/mint/${store}/catalog.json`;


/** The link that opens a build in Alto: an install link (workers/dashboard/src/pages/dashboard.tsx, ?install=). */
export const openLink = (page: string, bundle: string) => `${page}/?install=${encodeURIComponent(bundle)}`;

/** A Mint path on its origin: /mint/<store>/<app>/did.json and the rest. */
export function parseMintPath(pathname: string): { store: string; app?: string; file: string } | undefined {
  const m = /^\/mint\/([^/]+)\/(?:([^/]+)\/)?(did\.json|updates\.json|catalog\.json)$/.exec(pathname);
  if (!m || !SLUG.test(m[1]!) || (m[2] !== undefined && !SLUG.test(m[2]))) return undefined;
  if ((m[3] === "catalog.json") !== (m[2] === undefined)) return undefined;
  return { store: m[1]!, ...(m[2] ? { app: m[2] } : {}), file: m[3]! };
}

/** The DID document: the signing key(s) Mint holds for the app, and its production feed. */
export function didDocument(did: string, keys: PublicKey[], feed: string, moved?: { to: string; proof: string }) {
  const verificationMethod = keys.map((k, i) => ({
    id: i === 0 ? `${did}#mint` : `${did}#mint-${i}`,
    type: "Multikey",
    controller: did,
    publicKeyMultibase: toMultikey(k),
  }));
  return {
    "@context": ["https://www.w3.org/ns/did/v1", "https://w3id.org/security/multikey/v1"],
    id: did,
    verificationMethod,
    assertionMethod: verificationMethod.map((m) => m.id),
    service: [{ id: `${did}#updates`, type: UPDATES_TYPE, serviceEndpoint: feed }, ...(moved ? [{ id: `${did}#moved-to`, type: "AltoMovedTo", serviceEndpoint: moved.to, proof: moved.proof }] : [])],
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
 * The bundle with its manifest restamped as this app's build `build`: alto.did, alto.build and alto.update set,
 * alto.channels dropped (Mint's feed is the app's one channel for now), alto.minimumBuild dropped, version kept (0.0.<build> when it has none).
 * Every other file is copied as it is. Refuses a bundle without a manifest or an index page.
 */
export function restamp(wbn: Uint8Array, stamp: { did: string; build: number; feed: string }): Stamped {
  let bundle: Bundle;
  try {
    bundle = new Bundle(wbn);
  } catch {
    throw new MintError("not-a-bundle", "That isn't a Web Bundle (.wbn).");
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
  const name = typeof manifest.name === "string" && manifest.name.trim() ? cut(manifest.name.trim(), 60) : undefined;
  if (!name) throw new MintError("no-name", "The app's manifest needs a name.");
  const fields = { ...platformFields(manifest) };
  const replacedDid = typeof fields.did === "string" && fields.did !== stamp.did ? fields.did : undefined;
  fields.did = stamp.did;
  fields.build = stamp.build;
  fields.update = stamp.feed;
  delete fields.channels;
  // The author's floor counts in the author's builds, not Mint's: Mint rolls back by restamping (promotion).
  delete fields.minimumBuild;
  const heritage = publicHeritage(fields.heritage);
  if (heritage) fields.heritage = heritage;
  else delete fields.heritage;
  const version = typeof manifest.version === "string" && manifest.version.trim() ? manifest.version.trim().slice(0, 40) : `0.0.${stamp.build}`;
  const out = withPlatformFields({ ...manifest, version }, fields);
  const body = new TextEncoder().encode(`${JSON.stringify(out, null, 2)}\n`);

  const builder = new BundleBuilder(bundle.version);
  const manifestUrl = byPath.get(manifestAt)!;
  for (const url of urls) {
    const res = bundle.getResponse(url);
    if (url === manifestUrl) builder.addExchange(url, res.status, res.headers, body);
    else builder.addExchange(url, res.status, res.headers, res.body);
  }
  if (bundle.primaryURL) builder.setPrimaryURL(bundle.primaryURL);
  const description = typeof manifest.description === "string" ? cut(manifest.description.replace(/\s+/g, " ").trim(), 200) : undefined;
  return { wbn: builder.createBundle(), name, version, ...(description ? { description } : {}), ...(replacedDid ? { replacedDid } : {}) };
}

/** A deployment as Mint lists it. */
export interface Deployment {
  id: string;
  app: string;
  build: number;
  version: string;
  /** The signed bundle's hash (verify.ts bundleHash): the cloud's id for it. */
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
