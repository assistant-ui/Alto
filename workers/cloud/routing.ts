// How a request through an app's backend handle names an instance, and the
// checks that tie it to that app. Pure functions; worker.ts wires them up.
//
// No app origin serves these paths. An app reaches its backend through the
// appos-cloud handle (backend.fetch / backend.connect), a MessagePort to the
// Alto shell, which adds the app's token and sends the request to
// /api/cloud/app/* on its own origin; or itself, with its own DBAT token
// (backend.fetch; workers/dashboard/app-direct.ts), from the origin the
// token was handed to. The dashboard worker passes it here (AppEntry) without
// cookies. A URL an app fetches with no token of its own never reaches a backend.
//
//   /v1/whoami                         who the token is for
//   /v1/actors                         GET: the caller's LiveWorkers (owned or granted)
//   /v1/actors/<Class>                 POST: a new LiveWorker in the cloud
//   /v1/trash                          GET: the caller's deleted LiveWorkers, kept 30 days
//   /v1/actor/cloud-<Class>-<key>/<rest>  one LiveWorker
//   /v1/server/<rest>                  the app's alto.server module (its server Worker), as /<rest>
// <rest> is one of the platform's own calls (_members, _profiles, _people, _links, _join, _invitation (what a link gives, before a join), _rpc,
// _info, _upgrade, _oauth (the app's own sign-in, oauth/sign-in.ts); the shell's _delete, _restore, _purge, _openweb, _agents, _storage,
// _fork (a copy of the file, fork.ts), _export (a copy to download, export.ts), _blank (whether New may hand this draft out again); a CLI's _delete and _restore) or anything else, which goes to the app's fetch() as /<rest>.
//   /v1/at/<handle>/<folders>/<name>.git/<git's route>  git at a file's address, from the open web: no token, only if
//                                      its owner opened it (packages/protocol/src/address.ts)
import { labelForId } from "../../packages/app-bundle/src/swbn/identity";
import { CLASS_RE, KEY_RE, parseLiveWorkerId } from "../../packages/protocol/src/live-workers";
/** Alto's own hosts: backends never fetch these by URL, even when listed. */
export { isPlatformHost } from "../../packages/app-bundle/src/swbn/identity";

export const API_PREFIX = "/v1/";
const PLATFORM_CALLS = new Set(["_members", "_profiles", "_people", "_links", "_join", "_invitation", "_rpc", "_info", "_upgrade", "_delete", "_restore", "_purge", "_openweb", "_agents", "_storage", "_oauth", "_fork", "_export", "_blank"]);
/** The WebSocket subprotocol prefix that carries the token (browsers can't set headers on WebSockets). */
export const BEARER_PROTOCOL = "alto.bearer.";
/** The same for the DPoP proof that goes with a token bound to a key. */
export const DPOP_PROTOCOL = "alto.dpop.";
export const APP_PROTOCOL = "alto";

/** One LiveWorker: a Durable Object per class and key. */
export type InstanceTarget = { kind: "actor"; className: string; name: string; call?: string; path: string };

type Target =
  | { kind: "whoami" }
  | { kind: "actors" }
  | { kind: "trash" }
  | { kind: "create"; className: string }
  | { kind: "server"; path: string }
  | { kind: "network" }
  | { kind: "agree" }
  | InstanceTarget;

/** Parses an app path; undefined if it names nothing. */
export function parseTarget(pathname: string): Target | undefined {
  if (!pathname.startsWith(API_PREFIX)) return undefined;
  const parts = pathname.slice(API_PREFIX.length).split("/");
  if (parts[0] === "whoami" && parts.length === 1) return { kind: "whoami" };
  if (parts[0] === "actors" && parts.length === 1) return { kind: "actors" };
  if (parts[0] === "trash" && parts.length === 1) return { kind: "trash" };
  if (parts[0] === "actors" && parts.length === 2 && CLASS_RE.test(parts[1])) return { kind: "create", className: parts[1] };
  if (parts[0] === "network" && parts.length === 1) return { kind: "network" };
  if (parts[0] === "agree" && parts.length === 1) return { kind: "agree" };
  if (parts[0] === "server" && parts.length >= 2) return { kind: "server", path: `/${parts.slice(1).join("/")}` };
  const restOf = (from: number) => {
    const rest = parts.slice(from);
    // A first segment starting with "_" belongs to the platform.
    if (rest[0]?.startsWith("_")) {
      return rest.length === 1 && PLATFORM_CALLS.has(rest[0]) ? { call: rest[0], path: "/" } : undefined;
    }
    return { call: undefined, path: `/${rest.join("/")}` };
  };
  // Only LiveWorkers in the cloud come here; LiveWorkers on other hosts never do.
  if (parts[0] === "actor" && parts.length >= 2) {
    const ref = parseLiveWorkerId(parts[1]);
    if (!ref || ref.host !== "cloud" || !KEY_RE.test(ref.key)) return undefined;
    const rest = restOf(2);
    return rest && { kind: "actor", className: ref.name, name: ref.key, ...rest };
  }
  return undefined;
}

/**
 * The Durable Object name of a LiveWorker. Newlines can't occur in any part. The
 * leading "room" is kept: it names stored data, so it never changes.
 */
export function instanceName(app: string, target: { className: string; name: string }): string {
  return ["room", app, target.className, target.name].join("\n");
}

/** The token a request carries: Authorization: Bearer, or the WebSocket subprotocol. */
export function bearerOf(request: Request): string | undefined {
  const auth = request.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  const protocols = request.headers.get("sec-websocket-protocol");
  if (protocols) {
    for (const p of protocols.split(",").map((s) => s.trim())) {
      if (p.startsWith(BEARER_PROTOCOL)) return p.slice(BEARER_PROTOCOL.length);
    }
  }
  return undefined;
}

/** The DPoP proof a request carries: its `DPoP` header, or the WebSocket subprotocol. */
export function proofOf(request: Request): string | undefined {
  const proof = request.headers.get("dpop");
  if (proof) return proof;
  for (const p of (request.headers.get("sec-websocket-protocol") ?? "").split(",").map((s) => s.trim())) {
    if (p.startsWith(DPOP_PROTOCOL)) return p.slice(DPOP_PROTOCOL.length);
  }
  return undefined;
}

export class OriginError extends Error {
  code = "origin";
}

/**
 * A handle request must come from the Alto shell itself: the token's label
 * is label(app DID), and a browser's Origin (sent on every POST, CORS and
 * WebSocket request) is one of the shell origins, never an app's.
 * Sec-Fetch-Site, when sent, must be same-origin (the shell's own page).
 * A request with no Origin is not a browser's: that is how a CLI signed in
 * by device login sends its app token. Neither header proves a browser, since
 * any other program writes its own: a token bound to a key (`cnf.jkt`, the
 * shell's) stands only with `proofJkt`, the key the caller found a DPoP proof
 * for this very request signed with.
 */
export async function checkShell(
  request: Request,
  claims: { aud: string; lbl: string; via?: string; cnf?: { jkt: string } },
  shellOrigins: readonly string[],
  proofJkt?: string | null,
): Promise<string> {
  const expected = await labelForId(claims.aud).catch(() => "");
  if (!expected || expected !== claims.lbl) throw new OriginError("This token's app does not run on its origin.");
  if (claims.cnf && claims.cnf.jkt !== proofJkt) throw new OriginError("This token is bound to a key: send that key's proof for this request.");
  const origin = request.headers.get("origin");
  // A CLI's token (via: "cli") is never a browser's: any Origin or fetch metadata refuses it.
  if (claims.via === "cli") {
    if (origin !== null || request.headers.get("sec-fetch-site") !== null) throw new OriginError("A CLI token can't be used from a browser.");
    return claims.lbl;
  }
  if (!claims.cnf) throw new OriginError("A page's token must be bound to its key.");
  if (origin !== null && !shellOrigins.includes(origin)) throw new OriginError(`Requests from ${origin} are refused.`);
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin") throw new OriginError("Only the Alto shell reaches app backends.");
  return claims.lbl;
}

/** The app DID in a LiveWorker's CLI URL, <dashboard>/api/cloud/cli/app/<DID>/actor/<id>[/…]; undefined for any other URL. */
export function cliUrlApp(raw: string): string | undefined {
  try {
    const m = /^\/api\/cloud\/cli\/app\/([^/]+)\/actor\/[^/]+(?:\/|$)/.exec(new URL(raw).pathname);
    return m ? decodeURIComponent(m[1]) : undefined;
  } catch {
    return undefined;
  }
}
