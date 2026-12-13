// Service apps in the cloud (workers/dashboard/src/lib/services.ts): one call from an app's server to an action of a
// service app, for the person the server serves.
//
// The call goes app -> host -> the service app's home file, never through the shell: the caller's server fetches
// https://services.appos.invalid/<DID>/<action>, and its outbound fetch is the host's (Gateway), which knows the
// calling app from the server it runs and the person from the request it serves, not from anything the call says.
// The host checks the caller against the allowlist the service's newest build signs (appos.service.callers), then
// sends the call to the person's home file of the service app, as roles' calls go to a holder (roles.ts toHome),
// with caller().serving = { role: "service", app: <caller> }.
import { readRequestCapped } from "./bodies";
import { log } from "./worker";
import { toHome } from "./roles";
import { SERVICE_PATH, SERVICE_ROLE } from "../dashboard/src/lib/services";
import type { Deployed } from "./deploy";

/** The most a service call's body may be. */
export const MAX_SERVICE_REQUEST = 256 * 1024;

const refuse = (status: number, code: string, message: string) => Response.json({ error: code, message }, { status, headers: { "cache-control": "no-store" } });

/**
 * One call of `caller`'s (the DID of the app whose server made it) to `did`'s `action`, for `user`; undefined user (a
 * LiveWorker's fetch, which serves no one person) is refused.
 */
export async function serviceCall(
  exports: any,
  opts: { user: string | undefined; caller: string; did: string; action: string; request: Request },
): Promise<Response> {
  const { user, caller, did, action, request } = opts;
  const done = (res: Response, why?: string) => {
    log("service-call", { app: caller, service: did, action, status: res.status, ...(why ? { refused: why } : {}) });
    return res;
  };
  if (!user) return done(refuse(403, "no-user", "Only an app's server calls a service app: it serves one person."), "no-user");
  if (request.method !== "POST") return done(refuse(405, "method", "POST a service call, with a JSON body."), "method");
  const latest: Deployed | null = await exports.AppStore.getByName(did).latest();
  if (!latest?.service) return done(refuse(404, "not-a-service", `${did} serves no other apps (appos.service).`), "not-a-service");
  // The list the service's owner signed into its newest build: the caller can't add itself.
  if (!latest.service.callers.includes(caller)) return done(refuse(403, "not-allowed", `${did} doesn't list this app among the apps that may call it.`), "not-allowed");
  const body = await readRequestCapped(request, MAX_SERVICE_REQUEST);
  if (!body) return done(refuse(413, "too-large", `A service call's body is at most ${MAX_SERVICE_REQUEST >> 10} KB.`), "too-large");
  const res = await toHome(exports, {
    user,
    holder: did,
    serving: { role: SERVICE_ROLE, app: caller },
    path: `${SERVICE_PATH}${action}`,
    headers: new Headers({ "content-type": "application/json" }),
    body,
    signal: request.signal,
  });
  if (!res) return done(refuse(409, "not-set-up", "Open the service app once in appOS, signed in, to set it up."), "not-set-up");
  return done(res);
}
