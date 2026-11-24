// Settings → Hosts: the hosts this shell is signed in to (each with
// its URL, host token and DPoP key) and the default one, kept in the shell's
// IndexedDB on the dashboard origin. App frames run on their own origins and
// never read them; requests to a host go from this page (host-client.ts).
// Every saved host is registered with the LiveWorker router.
//
// The appOS cloud is in the list too, as "cloud": it can be the default, but
// it is signed in to with the appOS account, not added or removed here.
//
// Adding one: addHost() sends the page to the host's authorize page; the host
// sends it back to /settings with a code, and finishAddHost() trades it for
// the token. This shell's client_id is its metadata document
// (/oauth-client.json, served by the dashboard worker).
import { META, SAVED_HOSTS, req, store } from "../db";
import { registerLiveWorkerHost, setDefaultLiveWorkerHost } from "./hosts";
import { LiveWorkerHostClient, authorizeUrl, hostOrigin, newAuthorization, newDpopKey, redeemCode, revokeHostToken } from "./host-client";
import { CLOUD } from "./model";

const PENDING = "appos-host-pending";
const listeners = new Set<() => void>();
const unregister = new Map<string, () => void>();

export interface SavedHost {
  /** Its name in LiveWorker ids: its URL's host. */
  id: string;
  url: string;
  token: string;
  key: CryptoKeyPair;
  addedAt: number;
}

export interface SavedHosts {
  hosts: SavedHost[];
  /** "cloud" or a saved host's id. */
  default: string;
}

/** This shell as an OAuth client: its metadata document's URL, and where hosts send the user back. */
export const clientId = () => `${location.origin}/oauth-client.json`;
export const redirectUri = () => `${location.origin}/settings`;

export async function loadHosts(): Promise<SavedHosts> {
  let saved: Partial<SavedHosts> | undefined;
  try {
    saved = (await req((await store("readonly", META)).get(SAVED_HOSTS))) as Partial<SavedHosts> | undefined;
  } catch {
    /* no database: no hosts */
  }
  const hosts = Array.isArray(saved?.hosts) ? saved.hosts : [];
  const def = saved?.default && hosts.some((h) => h.id === saved.default) ? saved.default : CLOUD;
  return { hosts, default: def };
}

async function save(next: SavedHosts) {
  await req((await store("readwrite", META)).put(next, SAVED_HOSTS));
  register(next);
  for (const fn of listeners) fn();
}

function register({ hosts, default: def }: SavedHosts) {
  for (const off of unregister.values()) off();
  unregister.clear();
  for (const h of hosts) {
    try {
      unregister.set(h.id, registerLiveWorkerHost(new LiveWorkerHostClient(h)));
    } catch {
      /* a stored host this build can't read: left out */
    }
  }
  setDefaultLiveWorkerHost(unregister.has(def) ? def : CLOUD);
}

/** Registers the saved hosts (the shell calls this at start). */
export async function startHosts(): Promise<void> {
  register(await loadHosts());
}

/** Starts adding a host: off to its authorize page. Throws with a message for the settings page. */
export async function addHost(raw: string): Promise<void> {
  const typed = raw.trim();
  const url = hostOrigin(typed.includes("://") ? typed : `https://${typed}`);
  if (!url) throw new Error("The host's URL must be https (http only on localhost).");
  const { verifier, challenge, state } = await newAuthorization();
  sessionStorage.setItem(PENDING, JSON.stringify({ url, verifier, state }));
  location.assign(authorizeUrl(url, { clientId: clientId(), redirectUri: redirectUri(), challenge, state }));
}

/**
 * The host's answer on /settings (`?code=…&state=…` or `?error=…`), once:
 * the token for a code, kept with a new DPoP key. Adding a host again
 * replaces it. Undefined when the page wasn't opened by a host; throws with
 * a message when it went wrong.
 */
export async function finishAddHost(search: string): Promise<SavedHost | undefined> {
  const q = new URLSearchParams(search);
  if (!q.has("state") || (!q.has("code") && !q.has("error"))) return undefined;
  history.replaceState(history.state, "", location.pathname);
  const raw = sessionStorage.getItem(PENDING);
  sessionStorage.removeItem(PENDING);
  const pending = raw ? (JSON.parse(raw) as { url: string; verifier: string; state: string }) : undefined;
  if (!pending || pending.state !== q.get("state")) throw new Error("That answer from the host doesn't match a request from here. Add the host again.");
  // RFC 9207: the host says who answered; another host's answer is refused.
  const iss = q.get("iss");
  if (iss !== null && iss !== pending.url) throw new Error("That answer came from another host. Add the host again.");
  const error = q.get("error");
  if (error) throw new Error(error === "access_denied" ? "The host said no." : `The host refused: ${q.get("error_description") ?? error}.`);
  const key = await newDpopKey();
  const token = await redeemCode(pending.url, { code: q.get("code")!, verifier: pending.verifier, clientId: clientId(), redirectUri: redirectUri(), key });
  const host: SavedHost = { id: new URL(pending.url).host, url: pending.url, token, key, addedAt: Date.now() };
  const saved = await loadHosts();
  const old = saved.hosts.find((h) => h.id === host.id);
  await save({ ...saved, hosts: [...saved.hosts.filter((h) => h.id !== host.id), host] });
  if (old) await revokeHostToken(old.url, old.token, old.key).catch(() => {});
  return host;
}

/** Forgets a host here and revokes its token there. If it was the default, the cloud is. */
export async function removeHost(id: string): Promise<void> {
  const saved = await loadHosts();
  const host = saved.hosts.find((h) => h.id === id);
  if (!host) return;
  await save({ hosts: saved.hosts.filter((h) => h.id !== id), default: saved.default === id ? CLOUD : saved.default });
  await revokeHostToken(host.url, host.token, host.key).catch(() => {});
}

/** Makes "cloud" or a saved host the one new LiveWorkers go to. */
export async function setDefaultHost(id: string): Promise<void> {
  const saved = await loadHosts();
  if (id !== CLOUD && !saved.hosts.some((h) => h.id === id)) return;
  await save({ ...saved, default: id });
}

export function onHostsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
