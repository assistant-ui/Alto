// Service apps: an app that serves other apps through fixed actions, such as the Google Calendar connector's
// listEvents and getEvent. The cloud and the manifest's reader share this file.
//
// - A service app says so in its signed manifest, with the apps that may call it by exact DID:
//   "appos": { "service": { "callers": ["did:web:…:calendar"] } }. The list is signed into each version, so a caller
//   can't grant itself access; a new list is a new release.
// - A caller's server calls an action with POST https://services.appos.invalid/<service DID>/<action> and a JSON body.
//   Its outbound fetch goes to the host (the cloud's Gateway), never through the shell: the host knows the calling app
//   from the server it runs (its props), checks it against the service's newest build's list, and sends the call to
//   the person's home file of the service app, as POST /appos/service/<action>, with env.appos.caller().serving =
//   { role: "service", app: <caller DID> }, which only the host sets (workers/cloud/services.ts).
// - The service app answers each action itself, and never hands out what it holds (a token, a key).
import { parseDid } from "./swbn/identity.ts";

/** The host a caller's server fetches to call a service app's action. Never a real host: the Gateway answers it. */
export const SERVICE_HOST = "services.appos.invalid";

/** The path a service app's home file gets each action at: SERVICE_PATH + action. */
export const SERVICE_PATH = "/appos/service/";

/** What caller().serving.role is on a service call. */
export const SERVICE_ROLE = "service";

/** An action's name: a word, like listEvents. */
export const ACTION_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/** The most callers one service lists. */
const MAX_CALLERS = 64;

/** appos.service: the apps that may call it, by exact DID. */
export interface ServiceInfo {
  callers: string[];
}

/** appos.service: { callers: [DID, …] }, the well-formed DIDs once each; undefined when it names none. */
export function parseService(v: unknown): ServiceInfo | undefined {
  if (!v || typeof v !== "object" || Array.isArray(v)) return undefined;
  const callers = (v as { callers?: unknown }).callers;
  if (!Array.isArray(callers)) return undefined;
  const out = [...new Set(callers.filter((c): c is string => typeof c === "string" && !!parseDid(c)))].slice(0, MAX_CALLERS);
  return out.length ? { callers: out } : undefined;
}

/** A service call's URL, parsed: the service's DID and the action; undefined for any other URL. */
export function parseServiceUrl(url: URL): { did: string; action: string } | undefined {
  if (url.hostname !== SERVICE_HOST) return undefined;
  const m = /^\/([^/]+)\/([^/]+)$/.exec(url.pathname);
  if (!m) return undefined;
  let did: string;
  try {
    did = decodeURIComponent(m[1]!);
  } catch {
    return undefined;
  }
  return parseDid(did) && ACTION_RE.test(m[2]!) ? { did, action: m[2]! } : undefined;
}
