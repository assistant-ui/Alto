// LiveWorkers: ids and roles.
// Pure; the cloud worker and the shell share it.
//
// A LiveWorker id names its host, its class and its key:
// "cloud-Board-<key>", "home.example.com-Board-<key>". The host is "cloud"
// or a host's name (its URL's host, lowercase); a class starts with a
// capital and has no "-", so the first "-" before a capital ends the host
// and the next "-" ends the class. The key is the rest.
//
// On a host's own wire an id has no host part: "Board-<key>" (hostLiveWorkerId).
// The shell adds the host, so a host never needs to know its own name.

/** Roles the platform assigns. The app decides what each may do. */
export const ROLES = ["owner", "editor", "viewer"] as const;
export type Role = (typeof ROLES)[number];
/** Roles an owner can grant. Whose the file is changes only by handing it over (workers/cloud/files/sharing/hand-over.ts). */
export type GrantRole = Exclude<Role, "owner">;

export const isRole = (r: unknown): r is Role => typeof r === "string" && (ROLES as readonly string[]).includes(r);
export const isGrantRole = (r: unknown): r is GrantRole => r === "editor" || r === "viewer";

/** The Alto cloud's host name in LiveWorker ids. */
export const CLOUD = "cloud";
/** The Alto cloud's name as people read it. */
export const CLOUD_NAME = "Alto Cloud";
/** "cloud", or a host's name: a lowercase DNS name, maybe with a port. */
export const HOST_RE = /^(?=.{1,259}$)[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?::\d{1,5})?$/;
export const CLASS_RE = /^[A-Z][A-Za-z0-9_]{0,63}$/;
export const KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
/** The longest id: host, class and key with their two dashes. */
const MAX_LIVE_WORKER_ID = 259 + 1 + 64 + 1 + 64;

export interface LiveWorkerRef {
  /** The host it runs on: "cloud", or a host's name ("home.example.com"). */
  host: string;
  /** The LiveWorker's class, as the manifest names it. */
  name: string;
  /** Its key on that host. */
  key: string;
}

export function liveWorkerId({ host, name, key }: LiveWorkerRef): string {
  if (!HOST_RE.test(host) || !CLASS_RE.test(name) || !KEY_RE.test(key)) throw new Error("Not a valid LiveWorker id.");
  return `${host}-${name}-${key}`;
}

export function parseLiveWorkerId(id: unknown): LiveWorkerRef | undefined {
  if (typeof id !== "string" || id.length > MAX_LIVE_WORKER_ID) return undefined;
  const m = /^([a-z0-9.:-]+?)-([A-Z][A-Za-z0-9_]*)-(.+)$/.exec(id);
  if (!m) return undefined;
  const ref = { host: m[1], name: m[2], key: m[3] };
  return HOST_RE.test(ref.host) && CLASS_RE.test(ref.name) && KEY_RE.test(ref.key) ? ref : undefined;
}

/** What a host answers (401) to a sign-in of this shell's that it no longer takes, or that isn't there: signing in to it again mends that. Any other 401 is of the one request (a proof whose clock is off). */
export const SIGN_IN_ENDED = "invalid_token";

/** An id on a host's own wire, without the host: "Board-<key>". */
export function hostLiveWorkerId({ name, key }: Omit<LiveWorkerRef, "host">): string {
  if (!CLASS_RE.test(name) || !KEY_RE.test(key)) throw new Error("Not a valid LiveWorker id.");
  return `${name}-${key}`;
}

export function parseHostLiveWorkerId(id: unknown): Omit<LiveWorkerRef, "host"> | undefined {
  if (typeof id !== "string" || id.length > 64 + 1 + 64) return undefined;
  const i = id.indexOf("-");
  const ref = { name: id.slice(0, i), key: id.slice(i + 1) };
  return i > 0 && CLASS_RE.test(ref.name) && KEY_RE.test(ref.key) ? ref : undefined;
}

/**
 * What there is of each person, by their id: a copy of `entries` that has these alone. A plain object also has what every
 * object has, so `in` and a look by an id find something under names nobody put there.
 * It can be stored and sent as JSON, but no call to another Durable Object takes it: spread it into a plain one for that.
 */
export const byPerson = <T>(entries?: Readonly<Record<string, T>>): Record<string, T> => Object.assign(Object.create(null), entries);

/** Who holds what in one LiveWorker: the owner, plus grants (byPerson). */
export interface Grants {
  owner: string;
  grants: Record<string, GrantRole>;
}

export function grantsFrom(owner: string, stored: Record<string, GrantRole> | undefined): Grants {
  const grants = byPerson<GrantRole>();
  for (const [u, r] of Object.entries(stored ?? {})) if (u !== owner && isGrantRole(r)) grants[u] = r;
  return { owner, grants };
}

/** The roles of `user`, or [] when they hold none. */
export function rolesOf(g: Grants, user: string): Role[] {
  if (user === g.owner) return ["owner"];
  const r = g.grants[user];
  return r ? [r] : [];
}

export class GrantError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/**
 * Applies a grant by `by`: only the owner grants; role null revokes. Returns
 * the new grants, or throws GrantError.
 */
export function applyGrant(g: Grants, by: string, user: unknown, role: unknown, max = 100): Grants {
  if (by !== g.owner) throw new GrantError("forbidden", "Only the owner can change who has access.", 403);
  const who = typeof user === "string" ? user.trim() : "";
  if (!who || who.length > 200 || /\s/.test(who)) throw new GrantError("bad-user", "Send { user: <user id> }.");
  if (who === g.owner) throw new GrantError("bad-user", "The owner already has every role.");
  const grants = byPerson(g.grants);
  if (role === null) delete grants[who];
  else if (!isGrantRole(role)) throw new GrantError("bad-role", 'role is "editor" or "viewer".');
  else {
    if (!(who in grants) && Object.keys(grants).length >= max) throw new GrantError("quota", `This file has reached its limit of ${max} people.`, 507);
    grants[who] = role;
  }
  return { owner: g.owner, grants };
}

// --- Trash: a deleted cloud LiveWorker waits 30 days, then goes for good.

export const TRASH_DAYS = 30;
const DAY = 86400_000;

/** When a LiveWorker deleted at `deleted` goes for good. */
export const purgeAt = (deleted: number) => deleted + TRASH_DAYS * DAY;

/** Whether a LiveWorker deleted at `deleted` is due to go for good at `now`. */
export const trashExpired = (deleted: number, now: number) => now >= purgeAt(deleted);
