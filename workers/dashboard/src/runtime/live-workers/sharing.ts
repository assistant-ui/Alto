import type { BackendApp, FileApp } from "../backend/app";
import { sendByDid } from "../backend/cloud";
import { actorCall, limitedCall } from "./calls";

/**
 * Who a file is shared with grows by the person's choice in Alto's Share sheet, never an app's (Simon, Dec 12): an
 * app frame's call to add members or make links (`_members` POST, `_links`, `_invite`) is refused and opens the Share
 * sheet instead, so an app built on an older SDK (alto.share() through _invite) still gets the person there. Its
 * LiveWorker id, else undefined.
 */
export const shareCallOf = (path: string) => /^\/actor\/([^/?]+)\/_(?:members|links|invite)(?:[/?]|$)/.exec(path)?.[1];

/**
 * The share links the person confirmed joining in the shell (ShareOpen), by LiveWorker id: the app's own `_join`
 * with that key (liveWorkers.launched()) is answered here as joined; any other `_join` from a frame is refused.
 */
const shellJoins = new Map<string, string>();
export function noteShellJoin(liveWorker: string, key: string): void {
  shellJoins.set(liveWorker, key);
}

/**
 * Whether a frame's `_join` is done already: the shell made it with the same key, or the person is on the file anyway
 * (a relaunch after a reload, its _info answers). It never joins anyone.
 */
export async function joinedByShell(current: () => Promise<BackendApp>, path: string, body: ArrayBuffer | undefined, signal: AbortSignal): Promise<boolean> {
  const id = /^\/actor\/([^/?]+)\/_join(?:\?|$)/.exec(path)?.[1];
  if (!id) return false;
  try {
    const key = body instanceof ArrayBuffer && (JSON.parse(new TextDecoder().decode(body)) as { key?: unknown }).key;
    if (typeof key === "string" && shellJoins.get(decodeURIComponent(id)) === key) return true;
  } catch {
    /* not JSON: asked below */
  }
  const app = await current();
  signal.throwIfAborted();
  return (await actorCall(app, decodeURIComponent(id), "_info", "GET", undefined, signal).catch(() => undefined))?.ok === true;
}

/**
 * What a share link gives, before the person joins (pages/share-open.tsx): the role, the file's name and who owns it; or
 * that they are on it already. It joins no one. The key goes in the body, never in an address.
 */
export type LinkGives = { member: true } | { member?: undefined; role: "editor" | "viewer"; name?: string; owner: { handle?: string; image?: string } };
export const askLink = (did: string, id: string, key: string) => limitedCall<LinkGives>(did, id, "read", undefined, (signal) => sendByDid(did, id, "_invitation", "POST", { key }, signal));
/** Joins a file by its link's key, with the role the file gives then, whatever askLink said a moment before. */
export const joinByLink = (did: string, id: string, key: string) => limitedCall(did, id, "change", undefined, (signal) => sendByDid(did, id, "_join", "POST", { key }, signal));

/** The shell's Share sheet: a file's people, links and info, as its host answers them (limitedCall). */
export async function shareCall<T>(app: FileApp, id: string, call: "_info" | "_members" | "_links" | "_people" | "_openweb" | "_agents" | "_storage", method = "GET", body?: unknown, still?: string): Promise<T> {
  return limitedCall<T>(app.did, id, method === "GET" ? "read" : "change", still, (signal) => actorCall(app, id, call, method, body, signal));
}
