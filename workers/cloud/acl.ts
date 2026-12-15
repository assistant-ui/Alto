// Who may open a cloud LiveWorker and how they got in: share links, the link each
// grant came by, and the access events the app hears. Pure functions over
// plain records; the AppRunner (worker.ts) keeps them in the LiveWorker's own kv.
//
// A link is a key that grants one role. The LiveWorker keeps only the key's hash
// (to check a join) and derives the key itself from a secret of its own and
// the link's id, so the owner can copy a live link again from any device.
// The two keys from before links (one per role, kv invite:<role>) became
// links of their own, with no expiry, and keep working until revoked or
// rotated. A rotation keeps a link's lifetime, so the link that replaces one
// of them never expires either (makeLink).
import { sha256Hex } from "../dashboard/src/lib/swbn/digest";
import { toBase64Url } from "../dashboard/src/lib/swbn/keys";
import { randomId, timingSafeEqual } from "./b64";
import type { GrantRole } from "../dashboard/src/lib/live-workers/model";

const LINK_TTL_MS = 7 * 86400_000;
export const LIMITS_ACL = {
  /** Links not revoked and not expired, per LiveWorker. */
  liveLinks: 20,
};

export interface Link {
  id: string;
  role: GrantRole;
  /** sha-256 of the key, hex. */
  keyHash: string;
  by: string;
  at: number;
  /** null: never (the links from before links, and the links rotated from them). */
  expiresAt: number | null;
  revokedAt?: number;
  /** The key from before links: kept in kv invite:<role>, not derived. */
  legacy?: true;
}

/** How a member got their role: a link's id, or "direct" (the owner granted it, or before links). */
export interface Via {
  via: string;
}

export type AccessType = "granted" | "role" | "revoked" | "left";

/** What the app's onAccess(event) gets; rev only grows, so a repeat can be told apart. */
export interface AccessEvent {
  type: AccessType;
  user: string;
  role?: GrantRole;
  was?: GrantRole;
  rev: number;
  at: number;
}

type LinkState = "live" | "revoked" | "expired";

export function linkState(l: Link, now: number): LinkState {
  if (l.revokedAt !== undefined) return "revoked";
  if (l.expiresAt !== null && now >= l.expiresAt) return "expired";
  return "live";
}

/**
 * The live links that never expire, by id: the keys from before links, and links rotated from them. Shared before
 * appOS's Share sheet, under an app's own approval (the Board's), they are rotated once (AppRunner #links).
 */
export const neverExpiringLive = (links: Record<string, Link>, now: number): string[] =>
  Object.values(links)
    .filter((l) => l.expiresAt === null && linkState(l, now) === "live")
    .map((l) => l.id);

export const liveLinks = (links: Record<string, Link>, now: number) => Object.values(links).filter((l) => linkState(l, now) === "live");

const enc = new TextEncoder();

export async function keyHash(key: string): Promise<string> {
  return sha256Hex(enc.encode(key));
}

/** A link's key: HMAC(secret, id), 24 bytes, base64url (the form share links carry). */
export async function linkKey(secret: string, id: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", k, enc.encode(`link:${id}`))).slice(0, 24));
}

export const newLinkId = () => randomId(9);

/** A new link for `role` by `by`; `like` keeps an old link's lifetime (a rotation). */
export async function makeLink(secret: string, role: GrantRole, by: string, now: number, like?: Link, ttl = LINK_TTL_MS): Promise<{ link: Link; key: string }> {
  const id = newLinkId();
  const key = await linkKey(secret, id);
  const expiresAt = like ? (like.expiresAt === null ? null : now + Math.max(0, like.expiresAt - like.at)) : now + ttl;
  return { link: { id, role, keyHash: await keyHash(key), by, at: now, expiresAt }, key };
}

/** The link a key opens, live or not; undefined for a key no link has. */
export async function linkForKey(links: Record<string, Link>, key: string): Promise<Link | undefined> {
  if (!key) return undefined;
  const h = await keyHash(key);
  let found: Link | undefined;
  // Every row is compared, so the time says nothing about which matched.
  for (const l of Object.values(links)) if (timingSafeEqual(l.keyHash, h)) found = l;
  return found;
}

