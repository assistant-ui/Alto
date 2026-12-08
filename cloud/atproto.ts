// appOS's Atmosphere service (01-spec/10-atproto.md): what an app may ask the user's PDS for, and how. The user
// connects their Atmosphere account once (Settings → Atmosphere, atproto OAuth with appOS as a confidential client);
// the DPoP-bound session stays in their AtprotoAccount (cloud/atproto-account.ts), and appOS makes each call for the
// app. Apps send XRPC requests without credentials and get the PDS's answer back.
//
// This file is the rules, with no Workers imports (unit tests run it): what an app's ceiling lets it send, which PDS
// scopes cover a set of grants, and the client's metadata. Scopes are read and written with @atproto/oauth-scopes,
// the parser the PDS itself uses, so appOS and the PDS never disagree on what a scope covers.
import { BlobPermission, RepoPermission, RpcPermission, ScopePermissions, SpacePermission, type SpacePermissionMatchOperation, type SpaceTarget } from "@atproto/oauth-scopes";
import { SpaceRef } from "@atproto/syntax";
import type { AtprotoInfo } from "../src/lib/swbn/manifest";

/** The most of a JSON request body, a blob, and an answer appOS passes along. */
export const MAX_ATPROTO_BODY = 1024 * 1024;
export const MAX_ATPROTO_BLOB = 5 * 1024 * 1024;
export const MAX_ATPROTO_ANSWER = 8 * 1024 * 1024;

/** Made-up hosts the test env's fake Atmosphere answers for (tests/fake-atproto.ts). */
export const TEST_ATPROTO_PLC = "https://plc.atproto.test";
export const TEST_ATPROTO_DOH = "https://doh.atproto.test/resolve";
/**
 * appOS's client origin in the test env. A client_id may not be on a reserved name (.test, .example), so it is a name
 * under assistant-ui.com that nothing serves: only the fake authorization server reads it, from the mock.
 */
export const TEST_ATPROTO_CLIENT = "https://appos-test.assistant-ui.com";
export const ATPROTO_PLC = "https://plc.directory";
export const ATPROTO_DOH = "https://cloudflare-dns.com/dns-query";

/** Where Settings → Atmosphere is: the PDS sends the browser back there. */
export const ATPROTO_CALLBACK_PATH = "/settings/atmosphere";
/**
 * Where appOS's client metadata documents are on the shell's origin: /atproto-client/<scope>.json, the scope
 * base64url-encoded. A PDS's authorization server takes only scopes a client's metadata lists word for word, and keeps
 * a client's metadata for 10 minutes (@atproto/oauth-provider), so each set of grants is its own client_id, whose
 * document is made from its URL alone: a new grant never waits on a cached document.
 */
export const ATPROTO_CLIENT_PREFIX = "/atproto-client/";
/** The longest scope a client_id carries (its URL stays well under every limit). */
const MAX_SCOPE = 1500;

export type AtprotoRefusalCode =
  | "bad-request"
  | "not-configured"
  | "not-connected"
  | "not-declared"
  | "ask"
  | "denied"
  | "scope"
  | "more-scope"
  | "reconnect"
  | "too-large"
  | "unavailable"
  | "no-caller";

export class AtprotoRefusal extends Error {
  constructor(
    readonly code: AtprotoRefusalCode,
    message: string,
  ) {
    super(message);
  }
}

/** The words each refusal goes out with: what the person or the app can do about it. */
export const REFUSAL_MESSAGES: Record<AtprotoRefusalCode, string> = {
  "bad-request": "That isn't an Atmosphere request appOS sends.",
  "not-configured": "Atmosphere accounts aren't set up on this appOS yet.",
  "not-connected": "Connect your Atmosphere account in appOS Settings first.",
  "not-declared": "This app doesn't declare appos.atproto in its manifest, so appOS makes no Atmosphere calls for it.",
  ask: 'The user hasn\'t allowed this app to use their Atmosphere account yet. Ask with appos.permissions.request("atproto"), or they allow it in appOS Settings.',
  denied: "The Atmosphere account is turned off for this app. The user can turn it on in appOS Settings.",
  scope: "This app's manifest doesn't declare that collection, blob type or service in appos.atproto.",
  "more-scope": "The Atmosphere account needs to allow more for this app. Connect it again in appOS Settings.",
  reconnect: "The Atmosphere account no longer accepts appOS's sign-in. Connect it again in appOS Settings.",
  "too-large": `The PDS's answer is over ${MAX_ATPROTO_ANSWER >> 20} MB.`,
  unavailable: "The PDS didn't answer. Try again.",
  "no-caller": "env.appos.atproto calls the PDS as the person a request comes from, while it runs: there is none here (a schedule, a webhook, the open web).",
};

export const refusal = (code: AtprotoRefusalCode, message = REFUSAL_MESSAGES[code]) => new AtprotoRefusal(code, message);

/** What the user allowed one app: allowed or not, and the ceiling they saw when they did. */
export interface AtprotoPolicy extends AtprotoInfo {
  allowed: boolean;
}

/**
 * The scope to ask the PDS for: "atproto" (who the account is), then repo, blob and rpc permissions covering every
 * ceiling given. Never identity:* or account:*: appOS doesn't change handles or account settings for anyone.
 */
export function scopeFor(ceilings: AtprotoInfo[]): string {
  const collections = [...new Set(ceilings.flatMap((c) => c.collections))].sort();
  const blobs = [...new Set(ceilings.flatMap((c) => c.blobs))].sort();
  const byAud = new Map<string, Set<string>>();
  for (const r of ceilings.flatMap((c) => c.rpc)) for (const m of r.lxm) byAud.set(r.aud, (byAud.get(r.aud) ?? new Set()).add(m));
  const out = ["atproto"];
  if (collections.length) out.push(new RepoPermission(collections as [never, ...never[]], ["create", "update", "delete"]).toString());
  if (blobs.length) out.push(new BlobPermission(blobs as [never, ...never[]]).toString());
  for (const [aud, lxm] of [...byAud].sort(([a], [b]) => a.localeCompare(b))) out.push(new RpcPermission(aud as never, [...lxm].sort() as [never, ...never[]]).toString());
  // Spaces: write the declared collections in any space of the type (each member writes into their own repo there),
  // and make and manage the person's own spaces of it (createSpace, putMembers).
  const byType = new Map<string, Set<string>>();
  for (const sp of ceilings.flatMap((c) => c.spaces ?? [])) for (const col of sp.collections) byType.set(sp.type, (byType.get(sp.type) ?? new Set()).add(col));
  for (const [type, cols] of [...byType].sort(([a], [b]) => a.localeCompare(b))) {
    out.push(new SpacePermission("*", type as never, "*", [...cols].sort() as [never, ...never[]], ["read_self", "create", "update", "delete"], undefined).toString());
    out.push(new SpacePermission("self", type as never, "*", undefined, ["read_self"], ["create", "update"]).toString());
  }
  return out.join(" ");
}

/** An app's call as it sends it: an XRPC request on the user's PDS, without credentials. */
export interface AtprotoRequest {
  method?: string;
  /** "/xrpc/<nsid>?<params>", as an atproto client's fetchHandler gets it. */
  path: string;
  headers?: Record<string, string>;
  body?: string | ArrayBuffer | null;
}

/** The call as appOS makes it, and what the session's scope must allow for it. */
export interface CheckedRequest {
  method: "GET" | "POST";
  nsid: string;
  path: string;
  headers: Record<string, string>;
  body: string | ArrayBuffer | null;
  /** What the PDS checks this call against; none for reads, which need no permission. */
  needs?:
    | { repo: { collection: string; action: "create" | "update" | "delete" } }
    | { blob: { mime: string } }
    | { rpc: { lxm: string; aud: string } }
    | { space: { target: SpaceTarget; op: SpacePermissionMatchOperation } };
}

const SPACE_WRITES: Record<string, "create" | "update" | "delete"> = {
  "com.atproto.space.createRecord": "create",
  "com.atproto.space.putRecord": "update",
  "com.atproto.space.deleteRecord": "delete",
};
const SPACE_READS = new Set(["com.atproto.space.getRecord", "com.atproto.space.listRecords"]);
const MEMBERS = new Set(["com.atproto.memberspace.putMembers", "com.atproto.memberspace.removeMembers"]);

const READS = new Set(["com.atproto.repo.getRecord", "com.atproto.repo.listRecords"]);
const WRITES: Record<string, "create" | "update" | "delete"> = {
  "com.atproto.repo.createRecord": "create",
  "com.atproto.repo.putRecord": "update",
  "com.atproto.repo.deleteRecord": "delete",
};
const UPLOAD = "com.atproto.repo.uploadBlob";
const PATH = /^\/xrpc\/([a-zA-Z0-9.-]{3,317})(\?[\x21-\x7e]*)?$/;

const bytesOf = (body: string | ArrayBuffer) => (typeof body === "string" ? new TextEncoder().encode(body).byteLength : body.byteLength);

/**
 * The request as appOS sends it to the PDS of `did`, if `ceiling` allows it; else a refusal. Reads and writes are on
 * the user's own repo, in a collection the ceiling names; a blob is of a type it names; a query for another service
 * (atproto-proxy) is a method it names at that service. Everything else on the PDS stays out of reach.
 */
export function checkRequest(req: unknown, ceiling: AtprotoInfo, did: string): CheckedRequest {
  const r = req as AtprotoRequest | null;
  if (!r || typeof r !== "object" || typeof r.path !== "string") throw refusal("bad-request", "Send { method, path, headers?, body? }.");
  const m = PATH.exec(r.path);
  if (!m) throw refusal("bad-request", "path is an XRPC path, like /xrpc/com.atproto.repo.getRecord?repo=…");
  const nsid = m[1]!;
  const method = (typeof r.method === "string" ? r.method : "GET").toUpperCase();
  if (method !== "GET" && method !== "POST") throw refusal("bad-request", "XRPC calls are GET or POST.");
  const inHeaders = Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const contentType = typeof inHeaders["content-type"] === "string" ? inHeaders["content-type"].split(";")[0]!.trim().toLowerCase() : undefined;
  const body = r.body === undefined || r.body === null ? null : r.body;
  if (body !== null && typeof body !== "string" && !(body instanceof ArrayBuffer)) throw refusal("bad-request", "body is a string, or bytes for a blob.");
  if (method === "GET" && body !== null) throw refusal("bad-request", "GET has no body.");
  const params = new URLSearchParams(m[2] ?? "");
  // Each parameter once: appOS checks the first of a repeated one, and a server might read another (?repo=me&repo=them).
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length) throw refusal("bad-request", "A query names each parameter once.");
  const proxy = inHeaders["atproto-proxy"];
  const json = (): Record<string, unknown> => {
    if (typeof body !== "string" || contentType !== "application/json") throw refusal("bad-request", `${nsid} takes a JSON body.`);
    if (bytesOf(body) > MAX_ATPROTO_BODY) throw refusal("bad-request", "The request body is over 1 MB.");
    try {
      const v = JSON.parse(body) as unknown;
      if (v && typeof v === "object" && !Array.isArray(v)) return v as Record<string, unknown>;
    } catch {}
    throw refusal("bad-request", `${nsid} takes a JSON object.`);
  };
  const jsonHeaders = { "content-type": "application/json" };

  if (proxy !== undefined) {
    const allowed = ceiling.rpc.some((x) => x.aud === proxy && x.lxm.includes(nsid));
    if (!allowed) throw refusal("scope", `This app doesn't declare ${nsid} at ${String(proxy).slice(0, 120)} in appos.atproto.rpc.`);
    if (method === "POST") json();
    return { method, nsid, path: r.path, headers: { "atproto-proxy": proxy, ...(method === "POST" ? jsonHeaders : {}) }, body, needs: { rpc: { lxm: nsid, aud: proxy } } };
  }
  if (READS.has(nsid)) {
    if (method !== "GET") throw refusal("bad-request", `${nsid} is a GET.`);
    if (params.get("repo") !== did) throw refusal("bad-request", "appOS reads the user's own repo: repo is their DID.");
    const collection = params.get("collection") ?? "";
    if (!ceiling.collections.includes(collection)) throw refusal("scope", `This app doesn't declare ${collection.slice(0, 120) || "that collection"} in appos.atproto.collections.`);
    return { method, nsid, path: r.path, headers: {}, body: null };
  }
  const action = WRITES[nsid];
  if (action) {
    if (method !== "POST") throw refusal("bad-request", `${nsid} is a POST.`);
    const input = json();
    if (input.repo !== did) throw refusal("bad-request", "appOS writes to the user's own repo: repo is their DID.");
    const collection = typeof input.collection === "string" ? input.collection : "";
    if (!ceiling.collections.includes(collection)) throw refusal("scope", `This app doesn't declare ${collection.slice(0, 120) || "that collection"} in appos.atproto.collections.`);
    return { method, nsid, path: r.path, headers: jsonHeaders, body, needs: { repo: { collection, action } } };
  }
  if (nsid === UPLOAD) {
    if (method !== "POST" || !(body instanceof ArrayBuffer)) throw refusal("bad-request", `${nsid} is a POST with the blob's bytes as its body.`);
    const mime = contentType ?? "";
    if (!ceiling.blobs.some((b) => new BlobPermission([b as never]).matches({ mime }))) throw refusal("scope", `This app doesn't declare ${mime.slice(0, 120) || "that type"} in appos.atproto.blobs.`);
    if (bytesOf(body) > MAX_ATPROTO_BLOB) throw refusal("bad-request", `Blobs are capped at ${MAX_ATPROTO_BLOB >> 20} MB.`);
    return { method, nsid, path: r.path, headers: { "content-type": mime }, body, needs: { blob: { mime } } };
  }
  if (nsid.startsWith("com.atproto.space.") || nsid.startsWith("com.atproto.memberspace.")) return checkSpace(r.path, nsid, method, params, body === null ? undefined : json, ceiling, did);
  throw refusal("bad-request", `appOS doesn't send ${nsid} for apps.`);
}

/** A space ref an app names, if it parses and is of a space type the ceiling declares. */
function spaceOf(raw: unknown, ceiling: AtprotoInfo): { ref: SpaceRef; collections: string[] } {
  let ref: SpaceRef;
  try {
    ref = SpaceRef.parse(String(raw));
  } catch {
    throw refusal("bad-request", "space is a space ref: at:space/<authority>/<type>/<skey>.");
  }
  const declared = ceiling.spaces?.find((x) => x.type === ref.spaceType);
  if (!declared) throw refusal("scope", `This app doesn't declare spaces of ${ref.spaceType.slice(0, 120)} in appos.atproto.spaces.`);
  return { ref, collections: declared.collections };
}

/**
 * A call in an atproto space (a pilot): records in the person's own repo in a space of a declared type, in a declared
 * collection (any space's: each member writes their own); making a memberspace of a declared type; and its members,
 * in a space the person holds. Reading other members' records takes a space credential, which appOS doesn't get yet.
 */
function checkSpace(path: string, nsid: string, method: "GET" | "POST", params: URLSearchParams, json: (() => Record<string, unknown>) | undefined, ceiling: AtprotoInfo, did: string): CheckedRequest {
  const post = (): Record<string, unknown> => {
    if (method !== "POST" || !json) throw refusal("bad-request", `${nsid} is a POST with a JSON body.`);
    return json();
  };
  const jsonHeaders = { "content-type": "application/json" };
  const action = SPACE_WRITES[nsid];
  if (action) {
    const input = post();
    if (input.repo !== did) throw refusal("bad-request", "appOS writes to the user's own repo in a space: repo is their DID.");
    const { ref, collections } = spaceOf(input.space, ceiling);
    const collection = typeof input.collection === "string" ? input.collection : "";
    if (!collections.includes(collection)) throw refusal("scope", `This app doesn't declare ${collection.slice(0, 120) || "that collection"} in its ${ref.spaceType} space.`);
    return { method, nsid, path, headers: jsonHeaders, body: JSON.stringify(input), needs: { space: { target: ref.toString(), op: { action, collection: collection as never } } } };
  }
  if (SPACE_READS.has(nsid)) {
    if (method !== "GET") throw refusal("bad-request", `${nsid} is a GET.`);
    if (params.get("repo") !== did) throw refusal("bad-request", "appOS reads the user's own repo in a space: repo is their DID.");
    const { ref, collections } = spaceOf(params.get("space"), ceiling);
    const collection = params.get("collection");
    if ((collection !== null || nsid === "com.atproto.space.getRecord") && !collections.includes(collection ?? "")) throw refusal("scope", `This app doesn't declare ${(collection ?? "that collection").slice(0, 120)} in its ${ref.spaceType} space.`);
    return { method, nsid, path, headers: {}, body: null, needs: { space: { target: ref.toString(), op: { action: "read_self" } } } };
  }
  if (nsid === "com.atproto.space.createSpace") {
    const input = post();
    const type = typeof input.spaceType === "string" ? input.spaceType : "";
    if (!ceiling.spaces?.some((x) => x.type === type)) throw refusal("scope", `This app doesn't declare spaces of ${type.slice(0, 120) || "that type"} in appos.atproto.spaces.`);
    if ((input.policy as { $type?: unknown } | undefined)?.$type !== "com.atproto.memberspace.policy") throw refusal("bad-request", "appOS makes memberspaces only: policy is a com.atproto.memberspace.policy.");
    return { method, nsid, path, headers: jsonHeaders, body: JSON.stringify(input), needs: { space: { target: { spaceType: type as never, authority: "self", skey: "*" }, op: { manage: "create" } } } };
  }
  if (MEMBERS.has(nsid) || nsid === "com.atproto.memberspace.listMembers") {
    const raw = nsid === "com.atproto.memberspace.listMembers" ? (method === "GET" ? params.get("space") : undefined) : post().space;
    if (raw === undefined) throw refusal("bad-request", `${nsid} is a GET.`);
    const { ref } = spaceOf(raw, ceiling);
    if (ref.spaceDid !== did) throw refusal("bad-request", "appOS manages members only in the user's own spaces.");
    const target = { spaceType: ref.spaceType, authority: "self" as const, skey: ref.skey };
    if (!MEMBERS.has(nsid)) return { method, nsid, path, headers: {}, body: null, needs: { space: { target, op: { action: "read_self" } } } };
    return { method, nsid, path, headers: jsonHeaders, body: JSON.stringify(post()), needs: { space: { target, op: { manage: "update" } } } };
  }
  throw refusal("bad-request", `appOS doesn't send ${nsid} for apps.`);
}

/** Whether the session's granted `scope` covers the call; else the user connects again, allowing more. */
export function scopeCovers(scope: string, needs: CheckedRequest["needs"]): boolean {
  if (!needs) return true;
  const p = new ScopePermissions(scope);
  if ("repo" in needs) return p.allowsRepo(needs.repo);
  if ("blob" in needs) return p.allowsBlob(needs.blob);
  if ("space" in needs) return p.allowsSpace(needs.space.target, needs.space.op);
  return p.allowsRpc(needs.rpc);
}

const b64u = (text: string) => btoa(String.fromCharCode(...new TextEncoder().encode(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The client_id whose metadata lists exactly `scope`. */
export const clientIdFor = (clientOrigin: string, scope: string) => `${clientOrigin}${ATPROTO_CLIENT_PREFIX}${b64u(scope)}.json`;

/**
 * The scope a client metadata path carries, or undefined when it isn't one appOS asks for: "atproto" first, then only
 * repo, blob and rpc permissions, so appOS's origin never vouches for a client that could ask for identity:* or
 * account:*.
 */
export function scopeOfClientPath(pathname: string): string | undefined {
  const m = /^\/atproto-client\/([A-Za-z0-9_-]{1,2048})\.json$/.exec(pathname);
  if (!m) return undefined;
  let scope: string;
  try {
    const bin = atob(m[1]!.replace(/-/g, "+").replace(/_/g, "/"));
    scope = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return undefined;
  }
  if (scope.length > MAX_SCOPE || b64u(scope) !== m[1]) return undefined;
  const [first, ...rest] = scope.split(" ");
  if (first !== "atproto") return undefined;
  const known = rest.every((t) => RepoPermission.fromString(t) || BlobPermission.fromString(t) || RpcPermission.fromString(t) || SpacePermission.fromString(t));
  return known && new Set(rest).size === rest.length ? scope : undefined;
}

/**
 * appOS's client metadata for `scope`, as a confidential client (private_key_jwt) at `clientOrigin`: the PDS sends
 * people back to Settings → Atmosphere on any of the shell's origins. The library adds the rest (DPoP, grant types,
 * the public JWKS).
 */
export function clientMetadataInput(clientOrigin: string, redirectOrigins: string[], scope: string) {
  if (scope.length > MAX_SCOPE) throw refusal("bad-request", "That's more than one Atmosphere sign-in can ask for. Turn some apps off in Settings.");
  return {
    client_id: clientIdFor(clientOrigin, scope),
    client_name: "appOS",
    client_uri: clientOrigin,
    redirect_uris: redirectOrigins.map((o) => `${o}${ATPROTO_CALLBACK_PATH}`) as [string, ...string[]],
    scope,
  };
}

/**
 * The fetch a test env's client goes through: https://<host>.atproto.test/<path> to the fake Atmosphere the mock
 * server runs (tests/cloud/mock-accounts.ts), everything else as it is.
 */
export function atprotoFetch(test: string | undefined, f: typeof fetch = fetch): typeof fetch {
  if (!test) return f;
  return (input, init) => {
    const req = new Request(input, init);
    const url = new URL(req.url);
    if (!url.hostname.endsWith(".atproto.test")) return f(req);
    return f(new Request(`${test}/${url.hostname}${url.pathname}${url.search}`, req));
  };
}
