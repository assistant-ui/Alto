import { bodiless } from "./answer.ts";
import { CloudError } from "./cloud-error.ts";
import { ask } from "./shell-ask.ts";

// --- Connections (apps/examples/gallery/api/frame-protocol.md, "Connections, sign-in & DBAT")
//
// The person's accounts at other services, held by Alto: GitHub and their Atmosphere account ("atproto", to publish
// records), each connected once in Alto Settings, and servers they choose (an MCP server, an
// API), connected in Alto's own dialog when the app asks. The app sends requests without
// credentials and Alto adds the token or key on the way out, only to the connection's own server. The app never
// sees one. Declared in the manifest: alto.connections { github: { scopes }, atproto: { scopes }, custom: true }.

export interface ConnectionInit {
  method?: string;
  /** Alto sets authorization itself; an app's own, and its cookies, are dropped. */
  headers?: Record<string, string> | Headers;
  /** A string, an object sent as JSON, or bytes (an Atmosphere account's uploadBlob: its content-type is the Blob's type unless headers name one). */
  body?: string | Record<string, unknown> | Blob | ArrayBuffer | ArrayBufferView | null;
}

/** The person's Atmosphere account, as connect("atproto") answers it. */
export interface AtmosphereAccount {
  did: string;
  /** Their handle now, when it checks out both ways. */
  handle?: string;
  /** The server their account is on (their PDS): where the connection's fetches go. */
  url: string;
}

/** A connection the app may use: never a credential. */
export interface Connection {
  /** What fetch takes: "github", "atproto", or a custom connection's id. */
  id: string;
  /** "github", "atproto" or "custom". */
  provider: string;
  /** Who it is connected as (a GitHub login, an Atmosphere handle), or the name it was added with. */
  label: string;
  /** The scopes the app may use (GitHub's "read", "write"; atproto's "repo:<collection>"); none for a custom connection. */
  scopes: string[];
  /** A custom connection's address, or the server the person's Atmosphere account is on: where its fetches go. */
  url?: string;
}

/**
 * One request through a connection, to a full https URL on its own server: connections.fetch("github",
 * "https://api.github.com/user") answers a Response. Send up to 1 MiB of text or JSON, or a blob of up to 20 MiB to an
 * Atmosphere account's uploadBlob. The text response can be up to 8 MiB. Redirects come back as they are.
 * Throws a CloudError when Alto won't make the call: "not-found" (no such connection for this app: never added, or
 * the person removed it), "host" (a URL that isn't the connection's server), "not-declared", "not-connected",
 * "reconnect", "bad-request", and for GitHub and atproto "denied" and "scope"; for atproto "approve" (Alto asks the
 * person's server to approve what the app may do: try again after).
 */
export async function connectionFetch(id: string, url: string, init: ConnectionInit = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (init.headers) new Headers(init.headers).forEach((v, k) => (headers[k] = v));
  const b = init.body;
  if (b instanceof Blob && b.type && !headers["content-type"]) headers["content-type"] = b.type;
  const body =
    b === undefined || b === null ? null
    : typeof b === "string" ? b
    : b instanceof Blob ? await b.arrayBuffer()
    : b instanceof ArrayBuffer ? b
    : ArrayBuffer.isView(b) ? new Uint8Array(b.buffer, b.byteOffset, b.byteLength).slice().buffer
    : JSON.stringify(b);
  const { answer } = await ask(
    "alto:connections",
    { op: "fetch", connection: id, request: { method: init.method ?? "GET", url, headers, body } },
    10 * 60_000,
  );
  const empty = bodiless(answer.status) || (init.method ?? "GET").toUpperCase() === "HEAD";
  return new Response(empty ? null : answer.body, { status: answer.status, headers: answer.headers });
}

/**
 * Asks for the person's Atmosphere account without a request: the same prompts the app's first call would get (connect
 * it in Settings, allow this app, approve on their server), and the account once all are done. Throws a CloudError
 * like fetch: "not-connected", "denied", "approve" (each means the person is being asked; call again after).
 */
export async function connect(provider: "atproto"): Promise<AtmosphereAccount> {
  return (await ask("alto:connections", { op: "connect", connection: provider }, 10 * 60_000)).account;
}

// --- GitHub: the "github" connection (apps/examples/gallery/api/frame-protocol.md, "Connections, sign-in & DBAT")

const GITHUB_API = "https://api.github.com";

/**
 * GitHub's REST or GraphQL API as the person: github.fetch("/repos/o/r/pulls/1") is connections.fetch("github",
 * "https://api.github.com/repos/o/r/pulls/1"). The first call asks the person (Alto's prompt); "not-connected" makes
 * Alto offer Connect GitHub itself.
 */
export const githubFetch = (path: string, init: ConnectionInit = {}): Promise<Response> => connectionFetch("github", path.startsWith("/") ? `${GITHUB_API}${path}` : path, init);

const GITHUB_PERMISSIONS = ["admin", "maintain", "push", "triage", "pull"] as const;
export type GithubPermission = "admin" | "maintain" | "write" | "triage" | "read";

/**
 * The person's access to owner/repo on GitHub: "admin", "maintain", "write", "triage", "read", or null when GitHub
 * shows them none (a private repository they can't see, one that doesn't exist or moved).
 */
export async function githubPermission(owner: string, repo: string): Promise<GithubPermission | null> {
  const res = await githubFetch(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`);
  if (res.status !== 200) {
    // A rate limit is a 403 too, and says nothing of the person's access.
    if (res.status === 429 || (res.status === 403 && (res.headers.get("x-ratelimit-remaining") === "0" || /rate limit/i.test(await res.text())))) {
      throw new CloudError("github", "GitHub's rate limit was reached. Try again in a few minutes.", res.status);
    }
    if ([301, 302, 307, 403, 404].includes(res.status)) return null;
    throw new CloudError("github", `GitHub answered ${res.status} for ${owner}/${repo}.`, res.status);
  }
  const r = (await res.json()) as { full_name?: string; permissions?: Record<string, boolean> };
  if ((r.full_name ?? "").toLowerCase() !== `${owner}/${repo}`.toLowerCase()) return null;
  const top = GITHUB_PERMISSIONS.find((k) => r.permissions?.[k] === true);
  return top === "push" ? "write" : top === "pull" ? "read" : (top ?? null);
}
