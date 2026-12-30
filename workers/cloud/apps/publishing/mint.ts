// Reached from a CLI on its device login (/api/cloud/cli/mint/…), the shell's Publish (/publish) and the public files
// (/mint/<store>/…: DID documents, feeds, the store's catalog), which the dashboard worker passes on to ShellEntry.
// Also reached from alto.town's Worker (TownEntry) and from the Mint app's LiveWorker
// (env.alto.host.call("mint", …), for that app only) through AppRunner.platformHostCall.
import type { CloudExports } from "../../platform/rpc";
import { innerBundle } from "../../../../packages/app-bundle/src/swbn/integrity";
import { MAX_DEPLOY_BYTES, MintError, type Deployment } from "./mint-core";
import { readMintDid } from "./mint-did";
import { readTownDid, TOWN, townPage } from "../../town-did";
import { personStore } from "../../town";
import type { Refused } from "../../identity/accounts/directory";
import { FROM_MINT } from "../../../dashboard/app-moves";
import type { SealingEnv } from "../../ai-keys";
import type { R2BucketLike } from "../../platform/config";
import { mintOrigin, storeName } from "../../identity/did/documents";
import { readManifest } from "../../../../packages/app-bundle/src/swbn/manifest";
import { findWbnManifest } from "../../../../packages/app-bundle/src/swbn/boot-manifest";
import { platformFields } from "../../../../packages/app-bundle/src/swbn/platform-key";
import { bundleMcpListingError } from "../../../../packages/app-bundle/src/swbn/mcp-listing";
import { fromBase64 } from "../../../../packages/app-bundle/src/swbn/keys";
import { isPlatformHost, parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { cleanHandle, HandleError, typedHandle } from "../../../../packages/protocol/src/handles";

export interface MintEnv extends SealingEnv {
  /** Alto's shell origins (platform/config.ts Env): the first is where Mint's public files live, the host its DIDs name, and the page its links open. */
  ALTO_SHELL_ORIGINS: string;
  /** The bucket the cloud's builds are served from (packages/protocol/src/bundle-url.ts). */
  BUNDLES: { get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>; head(key: string): Promise<unknown | null> };
  /** Where a build Mint signs in parts waits while it is checked and signed (mintSignParts), then is deleted. */
  BLOBS?: R2BucketLike;
}

/** An app as Mint lists it to its owner: its name and description are production's, the newest deploy's while it was never in production. */
export interface MintApp {
  slug: string;
  name: string;
  description?: string;
  did: string;
  feed: string;
  created: number;
  production: (Deployment & { promoted: number; links: Links }) | null;
  deployments: number;
  /** When it was unlisted (unlist): off the store's catalog, its feed empty. None while it is listed. */
  unlisted?: number;
  /** Alto took it down, or the whole store. */
  down?: true;
  /** It as visitors of the store see it. None while they don't: never in production, unlisted, or taken down. */
  shown?: ShownApp;
}

export interface Links {
  /** The signed build, public by hash. */
  bundle: string;
  /** Opens this build in Alto. */
  open: string;
}

/** An app as its store shows it to anyone: production's own words, the author's, as text to escape. */
export interface ShownApp {
  slug: string;
  did: string;
  name: string;
  description?: string;
  version: string;
  updated: number;
}

/**
 * Errors cross Durable Object RPC as their message only, so the store's methods answer a refusal as { refused } and
 * the callers here throw it again as a MintError, with its code and status. `cause`: what failed under it, in its own
 * words, for the log alone (mintRoute).
 */
export type Answer<T> = { ok: T } | { refused: { code: string; message: string; status: number; cause?: string } };

const causeOf = ({ cause }: Error): string | undefined => (cause instanceof Error ? (causeOf(cause) ?? cause.message) : typeof cause === "string" ? cause : undefined);

export async function answer<T>(work: () => T | Promise<T>): Promise<Answer<T>> {
  try {
    return { ok: await work() };
  } catch (e) {
    if (e instanceof MintError) return { refused: { code: e.code, message: e.message, status: e.status, cause: causeOf(e) } };
    throw e;
  }
}

async function unwrap<T>(a: Promise<Answer<T>>): Promise<T> {
  const r = await a;
  if ("refused" in r) throw new MintError(r.refused.code, r.refused.message, r.refused.status, { cause: r.refused.cause });
  return r.ok;
}

export const str = (v: unknown) => (typeof v === "string" ? v : undefined);

/** The store from before alto.town that `user` has, if any. */
async function oldStore(exports: CloudExports, user: string) {
  const slug: string | null = await exports.MintStore.getByName("dir").storeOf(user);
  return slug ? { slug, store: exports.MintStore.getByName(storeName(slug)) } : undefined;
}

/**
 * The name `user` publishes under, their handle: `wanted` when they pick one, which changes their handle (handles.ts
 * says when it may). Refuses one that isn't theirs to publish under (Directory mayPublish), which they may have from before.
 */
async function publicName(exports: CloudExports, user: string, wanted?: string): Promise<string> {
  const names = exports.Directory.getByName("all");
  if (wanted !== undefined) {
    let handle: string;
    try {
      handle = cleanHandle(wanted);
    } catch (e) {
      if (e instanceof HandleError) throw new MintError(e.code, e.message, e.status);
      throw e;
    }
    // Before it is theirs: Alto's team may have one as a handle.
    if (!(await names.mayPublish(user, handle))) throw new MintError("reserved", `Nothing is published under ${handle}, as it could be taken for a company, for Alto or for its team. Pick another name.`, 409);
    const r: { error?: { code: string; message: string; status: number } } = await names.set(user, handle);
    if (r.error) throw new MintError(r.error.code, r.error.message, r.error.status);
  }
  const name: string | null = await names.handleOf(user);
  if (!name) throw new MintError("no-name", `Pick the name you publish under: ${TOWN} has a page for it.`, 409);
  if (!(await names.mayPublish(user, name))) throw new MintError("reserved", `Your handle, @${name}, could be taken for a company, for Alto or for its team, so nothing is published under it. Pick another name.`, 409);
  return name;
}

/** `user`'s app is in production: their name, and the one in the app's DID if they had another then, answer on alto.town. */
async function makePublic(exports: CloudExports, user: string, name: string, app: string): Promise<void> {
  const names = exports.Directory.getByName("all");
  const under: string = await personStore(exports, user).townOf(app);
  await names.confirm(user, under);
  if (name !== under) await names.confirm(user, name);
}

/** Whether a call (mintCall's `op`) only reads the person's store: what it is, its apps, one app's deploys. */
export const mintReads = (op: unknown): boolean => op === "store" || op === "apps" || op === "app";

/**
 * One call for `user` on their store (create-store makes it, under the name given). What the CLI and the Mint app's
 * host call share. An app in a store they have from before is reached there.
 */
export async function mintCall(exports: CloudExports, user: string, op: unknown, input: unknown): Promise<unknown> {
  const i = (input ?? {}) as Record<string, unknown>;
  if (typeof op === "string" && op.startsWith("key-")) return heldCall(exports, user, op, i);
  if (op === "takedown" || op === "restore") return takedown(exports, user, str(i.what) ?? "", op === "takedown");
  const old = await oldStore(exports, user);
  const mine = personStore(exports, user);
  if (op === "create-store") {
    if (old && i.store !== old.slug) throw new MintError("has-store", `You have a store already: ${old.slug}. Your new apps are published at your ${TOWN} name.`, 409);
    if (!old) {
      await publicName(exports, user, str(i.store) ?? "");
      await mine.init(user);
    }
  }
  if (op === "store" || op === "create-store") {
    if (old) return { store: await unwrap(old.store.call(user, "store", {})) };
    const created: number | null = await mine.madeAt();
    const name: string | null = await exports.Directory.getByName("all").handleOf(user);
    return { store: created && name ? { slug: name, created, catalog: townPage(name) } : null };
  }
  const made = (await mine.madeAt()) !== null;
  if (!old && !made) throw new MintError("no-store", "You have no store yet. Make one first: mint store <name>, or open Mint.", 404);
  if (op === "apps") {
    const lists = await Promise.all(([old?.store, made && mine].filter(Boolean) as (typeof mine)[]).map((s) => unwrap(s.call(user, "apps", {}))));
    return { apps: lists.flatMap((l) => l.apps) };
  }
  if (old && (!made || (await old.store.has(str(i.app) ?? "")))) return unwrap(old.store.call(user, String(op), input));
  if (op === "promote" || op === "rollback" || op === "relist") {
    // In production is public, under their name now.
    const name = await publicName(exports, user);
    const done = await unwrap(mine.call(user, op, input));
    await makePublic(exports, user, name, String(i.app));
    return done;
  }
  return unwrap(mine.call(user, String(op), input));
}

/** A deploy for `user`, public only once promoted. Their first names their store (`store`, ignored after: it would change their handle). */
export async function mintDeploy(exports: CloudExports, user: string, input: { app: string; bytes: Uint8Array; note?: string; store?: string }): Promise<unknown> {
  const old = await oldStore(exports, user);
  if (old && (await old.store.has(input.app))) return unwrap(old.store.deploy(user, input.app, input.bytes, input.note));
  const mine = personStore(exports, user);
  const first = !old && (await mine.madeAt()) === null;
  if (first && !input.store) {
    throw new MintError("no-store", "You have no store yet. Name it: mint deploy --store <name>, or make it in Mint.", 404);
  }
  // Refused before a new name is taken: a handle changes only once in 30 days.
  await unwrap(mine.mayDeploy(input.app));
  const name = await publicName(exports, user, first ? input.store : undefined);
  await mine.init(user);
  return unwrap(mine.deploy(user, input.app, input.bytes, input.note, name));
}

/** What the shell shows of a person's publishing (its Publish button). */
export interface Publishing {
  /** Whose this is: a publish says it back, so what one person's page asks never goes out as another's (publishRoute). */
  user: string;
  /** Their handle, the name they publish under. */
  name: string;
  /** It is on alto.town already, so they aren't asked for it again. */
  confirmed: boolean;
  /** Nobody publishes under it (public-names.ts): they pick another. */
  keptBack: boolean;
  apps: PublishedApp[];
}
export interface PublishedApp {
  slug: string;
  did: string;
  /** What its page calls it: the name of the build people get. */
  name?: string;
  /** Its page while it is offered; none once it was taken off. */
  page?: string;
  /** Alto took it down. */
  down?: true;
  /** The random number of its first publish, so a device that has it and not the DID yet knows its app (release-key.ts). */
  once?: string;
}

export async function publishing(exports: CloudExports, user: string): Promise<Publishing> {
  const names = exports.Directory.getByName("all");
  const name: string = (await names.handleOf(user)) ?? "";
  const holder: { confirmed: boolean } | null = name ? await names.holder(name) : null;
  return { user, name, confirmed: !!holder?.confirmed, keptBack: !!name && !(await names.mayPublish(user, name)), apps: await personStore(exports, user).published(name) };
}

/**
 * Publishes an app from its person's device: signs `bytes` as the published app's next build and puts it in
 * production at once. `app`: the published app it is the next build of, else it is a new one, which the answer names
 * (`published`, its DID). Which app on the device is which published one only the device keeps (publish-dialog.tsx): any
 * app of the person's may be the next build of any of theirs, as they say, from any browser.
 * `once`: a random number of the device's for this first publish, the same each time it is sent again. `name`: the name
 * they picked, the first time.
 */
export async function publishApp(exports: CloudExports, user: string, input: { bytes: Uint8Array; app?: string; once?: string; name?: string }): Promise<Publishing & { published: string }> {
  if (!input.app && !/^[\w-]{16,64}$/.test(input.once ?? "")) throw new MintError("no-app", "Say which published app this is: reload Alto and try again.");
  let manifest: { name?: unknown } | undefined;
  try {
    manifest = findWbnManifest(innerBundle(input.bytes)) as typeof manifest;
  } catch {
    throw new MintError("not-a-bundle", "That isn't a Web Bundle (.wbn).");
  }
  const title = str(manifest?.name)?.trim();
  if (!title) throw new MintError("no-name", "The app's manifest needs a name.");
  // The shell takes it out first (publish-dialog.tsx): which app on the device it is, the cloud isn't told.
  if (platformFields(manifest)?.did !== undefined) throw new MintError("names-itself", "Reload Alto, then publish again.");
  const mine = personStore(exports, user);
  // Refused before a new name is taken: a handle changes only once in 30 days.
  await unwrap(mine.mayDeploy(input.app, true));
  const name = await publicName(exports, user, input.name);
  await mine.init(user);
  // One name means one app to its person, in the store they have from before too (mintCall).
  const old = await oldStore(exports, user);
  const slug: string = await unwrap(mine.publish(user, name, title, input.app ?? { once: input.once! }, input.bytes, old ? await old.store.slugs() : []));
  await makePublic(exports, user, name, slug);
  const now = await publishing(exports, user);
  return { ...now, published: now.apps.find((a) => a.slug === slug)!.did };
}

/** Takes the published app `slug` off alto.town (unlist): installed copies keep running. */
export async function unpublishApp(exports: CloudExports, user: string, slug: string): Promise<Publishing> {
  await unwrap(personStore(exports, user).call(user, "unlist", { app: slug }));
  return publishing(exports, user);
}

/**
 * Alto's team takes down a name (all its person ever published, under any name they had) or one app, or puts it back.
 * `what`: "simon", "simon/my-canvas", either with .alto.town, or an app's DID, one of a store from before too.
 */
async function takedown(exports: CloudExports, user: string, what: string, down: boolean): Promise<unknown> {
  if (!(await exports.Directory.getByName("all").memberNow(user, ""))) throw new MintError("forbidden", "Only Alto's team takes down names and apps.", 403);
  const old = what.startsWith("did:") ? readMintDid(what, what.split(":")[2] ?? "") : undefined;
  const plain = /^(?:https:\/\/)?([a-z0-9-]+)(?:\.alto\.town)?(?:(?:\/apps)?\/([a-z0-9-]+))?\/?$/.exec(what);
  const at = readTownDid(what) ?? (plain ? { name: plain[1]!, app: plain[2] } : undefined);
  const holder: { user: string } | null = !old && at ? await exports.Directory.getByName("all").holder(at.name) : null;
  const store = old ? exports.MintStore.getByName(storeName(old.store)) : holder && personStore(exports, holder.user);
  if (!store) throw new MintError("no-such", `Nothing here is ${JSON.stringify(what)}. Name a person (simon), an app (simon/my-canvas) or a DID.`, 404);
  const app = old?.app ?? at?.app;
  await unwrap(store.takedown(app ?? null, down));
  console.log(JSON.stringify({ src: "alto-cloud", event: down ? "mint-taken-down" : "mint-put-back", what, by: user }));
  return { what, down };
}

const heldName = (did: string) => `k:${did}`;
export const notHeld = (did: string) => new MintError("not-held", `Mint holds no key for ${did} you may sign with.`, 404);
export const notOwner = (did: string) => new MintError("forbidden", `Only the key's owner manages Mint's key for ${did}.`, 403);

function heldDid(v: unknown): string {
  const did = typeof v === "string" ? parseDid(v) : undefined;
  if (!did) throw new MintError("bad-did", `Name the app by its DID (did:web:…), not ${JSON.stringify(v)}.`);
  return did.id;
}

/**
 * key-add { did, key } (PKCS#8, base64url), key-carry { from, did } (the old DID's key, for the DID it moves to),
 * key-sign-move { did, to } (the old DID's move proof), key-challenge { did } then key-create { did, challenge, sig } (the challenge
 * signed by a key the DID lists now, base64url), key-rotate { did } (a new key beside the one held), key-remove { did }, key-share / key-unshare { did, member: "@handle" }. */
async function heldCall(exports: CloudExports, user: string, op: string, i: Record<string, unknown>): Promise<unknown> {
  const did = heldDid(i.did);
  const held = exports.MintStore.getByName(heldName(did));
  switch (op) {
    case "key-add": {
      let pkcs8: Uint8Array;
      try {
        pkcs8 = fromBase64(String(i.key ?? ""));
      } catch {
        throw new MintError("bad-key", "Send the private key as PKCS#8, base64url.");
      }
      return unwrap(held.heldAdd(user, did, pkcs8));
    }
    case "key-challenge":
      return unwrap(held.heldChallenge(user, did));
    case "key-create": {
      let sig: Uint8Array;
      try {
        sig = fromBase64(String(i.sig ?? ""));
      } catch {
        sig = new Uint8Array();
      }
      // No proof: only for a DID with no document yet (a new app, pnpm app:new), which heldCreate checks. On a host of
      // Alto's that would keep the name from its own apps (alto-os.com/apps/<name>), so it is the team's to ask.
      if (typeof i.challenge === "string" && sig.length) return unwrap(held.heldCreate(user, did, i.challenge, sig));
      const at = parseDid(did);
      if (at?.method === "web" && isPlatformHost(at.host) && (await exports.Directory.getByName("all").memberNow(user, "")) !== true) {
        throw new MintError("forbidden", `${at.host} is Alto's: only its team makes apps there. Yours are published at your ${TOWN} name: mint deploy.`, 403);
      }
      return unwrap(held.heldCreate(user, did));
    }
    case "key-carry": {
      // The key Mint holds for the app's old DID, held for its new one too (AUI-1063): its owner asks, and the new
      // DID's document names the old one as moved from and lists the key (heldAdd checks that).
      const from = heldDid(i.from);
      const { key } = (await unwrap(exports.MintStore.getByName(heldName(from)).heldCarry(user, from, did))) as { key: string };
      return unwrap(held.heldAdd(user, did, fromBase64(key)));
    }
    case "key-sign-move":
      // The old DID's proof for its move (identity.ts moveStatement), signed with the key Mint holds for it, or made for
      // an app in a store from before alto.town.
      if (did === FROM_MINT.did) return unwrap(exports.MintStore.getByName(storeName("assistant-ui")).signMove(user, FROM_MINT.app, heldDid(i.to)));
      return unwrap(held.heldSignMove(user, did, heldDid(i.to)));
    case "key-rotate":
      return unwrap(held.heldRotate(user, did));
    case "key-remove":
      return unwrap(held.heldRemove(user, did));
    case "key-share":
    case "key-unshare": {
      let handle: string;
      try {
        handle = typedHandle(i.member);
      } catch {
        throw new MintError("no-person", `Name the person by their handle (@name), not ${JSON.stringify(i.member)}.`, 400);
      }
      // Whose key it is comes first: nobody else hears whether somebody has the handle.
      await unwrap(held.heldOwned(user, did));
      const member: string | null | Refused = await exports.Directory.getByName("all").userOf(handle, false, user);
      if (member && typeof member === "object") throw new MintError(member.error.code, member.error.message, member.error.status);
      if (!member) throw new MintError("no-person", `No one has the handle @${handle}.`, 404);
      return unwrap(held.heldShare(user, did, member, op === "key-share"));
    }
    default:
      throw new MintError("bad-op", `Mint has no ${JSON.stringify(op)}.`, 400);
  }
}

/** What mintSign answers: the signed bundle, its hash, and the App Store upload's proof for it (5 minutes). */
export interface Signed {
  bundle: Uint8Array;
  did: string;
  hash: string;
  /** at=&sig=: partsProof(did, size, hash, at) signed with the app's key, what POST /api/cloud/store/<did> takes. */
  proof: string;
}

/** Signs `bytes` (a .wbn, signed or not) as the app its manifest names, with the key Mint holds for it. */
export async function mintSign(exports: CloudExports, user: string, bytes: Uint8Array): Promise<Signed> {
  if (bytes.length > MAX_DEPLOY_BYTES) throw new MintError("too-big", `A build is capped at ${MAX_DEPLOY_BYTES >> 20} MB.`, 413);
  const wbn = innerBundle(bytes);
  let did: string | undefined;
  try {
    did = readManifest(wbn).did;
  } catch {
    throw new MintError("not-a-bundle", "That isn't a Web Bundle (.wbn).");
  }
  if (!did) throw new MintError("no-did", "The bundle's manifest names no app (alto.did): Mint signs as the app its manifest names.");
  if (!parseDid(did)) throw new MintError("bad-did", `The manifest's alto.did isn't a DID: ${JSON.stringify(did)}.`);
  const listing = bundleMcpListingError(wbn);
  if (listing) throw new MintError("bad-listing", listing);
  return unwrap(exports.MintStore.getByName(heldName(did)).heldSign(user, did, wbn));
}

/**
 * A build over MAX_DEPLOY_BYTES, signed in parts and never held whole (AUI-854). The author's machine sends the size of
 * its unsigned Alto bundle ("begin", packed with its manifest naming the app), then the bundle in parts of partBytes
 * ("part"), then the parts' etags ("end"). Mint puts the parts together in R2, reads their head, signs its build hash,
 * checks the signed build by range reads as the App Store checks a build sent in parts (verifyDeployRange: every file
 * against its hash, against the live DID document), deletes the staged build and answers the signature: the author's
 * machine puts it in its bundle (sections.ts withSignatures), the same bytes Mint checked.
 */
export type SignParts =
  | { step: "begin"; size: number }
  | { step: "part"; id: string; part: number; bytes: Uint8Array }
  | { step: "end"; id: string; etags: string[] };

export interface SignedParts {
  did: string;
  /** The signature section's pair: the key's multikey and its signature, base64url. */
  signature: [string, string];
  /** The build hash, hex. */
  hash: string;
  proof: string;
}

export async function mintSignParts(exports: CloudExports, user: string, did: unknown, step: SignParts): Promise<unknown> {
  const id = heldDid(did);
  return unwrap(exports.MintStore.getByName(heldName(id)).heldParts(user, id, step));
}

/**
 * Signs a server secrets upload's payload (secrets.ts) with the key Mint holds for its app, for whoever may sign its
 * builds: `alto secrets` without --key. Only a fresh payload for that DID (secrets.ts readPayload): the key signs
 * nothing else this way, and Mint sees the values' digest, never a value. It answers only a signature the
 * DID document lists the key for now.
 */
export async function mintSignSecrets(exports: CloudExports, user: string, payload: Uint8Array): Promise<{ did: string; sig: string }> {
  let did: unknown;
  try {
    did = JSON.parse(new TextDecoder().decode(payload))?.did;
  } catch {
    did = undefined;
  }
  const id = heldDid(did);
  return unwrap(exports.MintStore.getByName(heldName(id)).heldSignSecrets(user, id, payload));
}

/**
 * The builds of `did` Mint needs the cloud to keep: its app's production, which the feed and the catalog link by hash.
 * None for a DID that isn't a Mint app here. The app's AppStore spares them when it prunes (AppBuilds.#makeRoom).
 */
export async function mintBundlesInUse(exports: CloudExports, env: MintEnv, did: string): Promise<string[]> {
  const town = readTownDid(did);
  if (town) {
    const holder: { user: string } | null = await exports.Directory.getByName("all").holder(town.name);
    return holder ? personStore(exports, holder.user).bundlesInUse(town.app) : [];
  }
  const mint = readMintDid(did, new URL(mintOrigin(env)).host);
  return mint ? exports.MintStore.getByName(storeName(mint.store)).bundlesInUse(mint.app) : [];
}
