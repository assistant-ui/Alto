// Who may open a cloud LiveWorker and how they got in: share links, the link each
// grant came by, and the access events the app hears. Pure functions over
// plain records; the AppRunner (worker.ts) keeps them in the LiveWorker's own kv.
//
// A link is a key that grants one role. The LiveWorker keeps only the key's hash
// (to check a join) and derives the key itself from a secret of its own and
// the link's id, so the owner can copy a live link again from any device.
// The two keys from before links (one per role, kv invite:<role>) became
// links of their own, with no expiry, and keep working until revoked or
// rotated.
import type { GrantRole } from "../src/lib/live-workers/model";

export const LINK_TTL_MS = 7 * 86400_000;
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
  /** null: never (only the links from before links). */
  expiresAt: number | null;
  revokedAt?: number;
  /** The key from before links: kept in kv invite:<role>, not derived. */
  legacy?: true;
}

/** How a member got their role: a link's id, or "direct" (the owner granted it, or before links). */
export interface Via {
  via: string;
  by: string;
  at: number;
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

export type LinkState = "live" | "revoked" | "expired";

export function linkState(l: Link, now: number): LinkState {
  if (l.revokedAt !== undefined) return "revoked";
  if (l.expiresAt !== null && now >= l.expiresAt) return "expired";
  return "live";
}

export const liveLinks = (links: Record<string, Link>, now: number) => Object.values(links).filter((l) => linkState(l, now) === "live");

const enc = new TextEncoder();
const hex = (buf: ArrayBuffer) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const b64url = (buf: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(buf)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export async function keyHash(key: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", enc.encode(key)));
}

/** A link's key: HMAC(secret, id), 24 bytes, base64url (the form share links carry). */
export async function linkKey(secret: string, id: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url((await crypto.subtle.sign("HMAC", k, enc.encode(`link:${id}`))).slice(0, 24));
}

export const newLinkId = () => b64url(crypto.getRandomValues(new Uint8Array(9)).buffer as ArrayBuffer);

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
  for (const l of Object.values(links)) if (sameHex(l.keyHash, h)) found = l;
  return found;
}

function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/** A role lower than another (editor > viewer): the platform closes the person's connections then too. */
export const lowered = (was: GrantRole | undefined, now: GrantRole | undefined) => was === "editor" && now === "viewer";
