// An agent signing in to one file through appOS's OAuth server (docs/oauth.md), the way an MCP client does it, with
// the person's consent given through the consent page's API (no browser). For the cloud suites.
import { expect } from "@playwright/test";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell, mockRoute } from "./client";

export const uniq = () => Math.random().toString(36).slice(2, 10);
const b64url = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const post = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

export async function pkce() {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const challenge = b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  return { verifier, challenge };
}

export const REDIRECT = "http://127.0.0.1:43210/callback";

/** A client metadata document served at a fresh https URL (through the cloud's test fetch server); its client_id. */
export async function clientDoc(extra: Record<string, unknown> = {}, name = "Test Agent"): Promise<string> {
  const id = `https://agent-${uniq()}.example/oauth/client.json`;
  await mockRoute(id, { client_id: id, client_name: name, redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], token_endpoint_auth_method: "none", ...extra });
  return id;
}

/** An owner's file that has run once (the probe's /claims; another backend starts on its first call), at /<owner>/<name>; `address` is its URL. */
export async function ownedFile(appos: Record<string, unknown> = {}, backend?: string) {
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos, ...(backend ? { backend } : {}) });
  const sub = `owner-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const name = `File ${uniq()}`;
  const id = (await owner.json(`/actors/Probe?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const liveWorker = `/actor/${id}`;
  if (!backend) expect((await owner.json(`${liveWorker}/claims`)).status).toBe(200);
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  return { app, sub, shell, owner, id, liveWorker, name, address: `${DASHBOARD}/${sub}/${encodeURIComponent(name)}` };
}

export interface AuthorizeParams {
  client_id: string;
  resource?: string;
  redirect_uri?: string;
  state?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  response_type?: string;
  [k: string]: string | undefined;
}

export function authorizeQuery(p: AuthorizeParams): string {
  const q = new URLSearchParams();
  const all = { response_type: "code", redirect_uri: REDIRECT, code_challenge_method: "S256", ...p };
  for (const [k, v] of Object.entries(all)) if (v !== undefined) q.set(k, v);
  return `?${q}`;
}

/** The consent page's first call: what it shows, or the refusal. */
export async function checkRequest(shell: Shell, query: string) {
  const res = await shell.fetch("/api/cloud/oauth/request", post({ query }));
  return { status: res.status, body: (await res.json()) as any };
}

/** Allow (or Deny) on the consent page: where it sends the person back. */
export async function decide(shell: Shell, request: string, allow: boolean): Promise<URL> {
  const res = await shell.fetch("/api/cloud/oauth/decide", post({ request, allow }));
  const body = (await res.json()) as { redirect?: string; message?: string };
  if (!body.redirect) throw new Error(`decide: ${res.status} ${body.message}`);
  return new URL(body.redirect);
}

export async function token(form: Record<string, string>, headers: Record<string, string> = {}) {
  const res = await fetch(`${DASHBOARD}/oauth/token`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() });
  return { status: res.status, headers: res.headers, body: (await res.json()) as any };
}

/** The whole flow: consent as `shell`'s person, then the code for tokens. */
export async function connect(shell: Shell, resource: string, client?: string) {
  const client_id = client ?? (await clientDoc());
  const { verifier, challenge } = await pkce();
  const state = uniq();
  const checked = await checkRequest(shell, authorizeQuery({ client_id, resource, code_challenge: challenge, state }));
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  const back = await decide(shell, checked.body.request, true);
  expect(back.searchParams.get("state")).toBe(state);
  expect(back.searchParams.get("iss")).toBe(DASHBOARD);
  const code = back.searchParams.get("code")!;
  const t = await token({ grant_type: "authorization_code", code, client_id, redirect_uri: REDIRECT, code_verifier: verifier, resource });
  expect(t.status, JSON.stringify(t.body)).toBe(200);
  return { client_id, code, verifier, access: t.body.access_token as string, refresh: t.body.refresh_token as string, checked: checked.body };
}

/** A JWT's payload, unverified: what a test reads of a token it was given. */
export const claimsOf = (jwt: string) => JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()) as Record<string, unknown>;
