// What the tests drive apposd with: appOS's own shell client (the kit carries it), signed bundles of real apps, and a
// browser's part of the sign-in (the approve page's form).
import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listenFetch } from "@assistant-ui/pinboard/node";
import {
  LiveWorkerHostClient,
  authorizeUrl,
  didKeyFor,
  discoverHost,
  newAuthorization,
  newDpopKey,
  packFiles,
  parseLiveWorkerId,
  redeemCode,
  sha512Hex,
  innerBundle,
  signBundle,
  webCryptoSigner,
  type HostedApp,
} from "../src/kit.ts";
import { hashPassword } from "../src/password.ts";
import { createApposd, type ApposdOptions } from "../src/server.ts";
import { openStore } from "../src/store.ts";

export const PASSWORD = "correct horse battery staple";
const fixtures = join(import.meta.dirname, "fixtures");

export type Key = Awaited<ReturnType<typeof newKey>>;

export async function newKey() {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  return { raw, did: didKeyFor(raw), signer: webCryptoSigner(pair.privateKey, raw) };
}

export interface Signed {
  did: string;
  bytes: Uint8Array;
  hash: string;
  app: HostedApp;
  version: string;
}

/** A build of a fixture app (tests/fixtures/<fixture>/backend.js), signed by `key` as its did:key. */
export async function signed(
  key: Key,
  fixture: string,
  className: string,
  build: number,
  extra: { network?: string[]; home?: boolean; signer?: Key } = {},
): Promise<Signed> {
  const version = `1.0.${build}`;
  const wbn = packFiles([
    { path: "/index.html", body: `<!doctype html><link rel="manifest" href="/manifest.webmanifest">` },
    {
      path: "/manifest.webmanifest",
      body: JSON.stringify({
        name: fixture,
        version,
        appos: {
          did: key.did,
          build,
          actors: { [className]: { main: "backend.js" } },
          ...(extra.network ? { network: extra.network } : {}),
          ...(extra.home ? { home: true } : {}),
        },
      }),
    },
    { path: "/backend.js", body: readFileSync(join(fixtures, fixture, "backend.js"), "utf8") },
  ]);
  const bytes = await signBundle(wbn, key.did, [(extra.signer ?? key).signer]);
  const hash = await sha512Hex(innerBundle(bytes));
  return { did: key.did, bytes, hash, version, app: { did: key.did, bundle: bytes.slice().buffer } };
}

export interface Host {
  origin: string;
  dataDir: string;
  host: Awaited<ReturnType<typeof createApposd>>;
  /** Stops the host (its boxes end); its data stays for restart(). */
  stop(): Promise<void>;
  restart(): Promise<void>;
  close(): Promise<void>;
}

/** apposd on 127.0.0.1, owned by "Kinfe" with PASSWORD, in a data folder of its own. */
export async function startHost(options: Partial<ApposdOptions> = {}): Promise<Host> {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), "apposd-test-")));
  const store = openStore(join(dataDir, "apposd.sqlite"));
  store.setOwner({ id: "u_owner", name: "Kinfe", password: await hashPassword(PASSWORD) });
  store.close();
  let host: Awaited<ReturnType<typeof createApposd>> | undefined;
  const server = await listenFetch({ fetch: (r) => host!.fetch(r) }, { port: 0, host: "127.0.0.1" });
  const origin = `http://127.0.0.1:${server.port}`;
  const make = () => createApposd({ dataDir, origin, log: () => {}, onLog: () => {}, ...options });
  host = await make();
  const out: Host = {
    origin,
    dataDir,
    get host() {
      return host!;
    },
    async stop() {
      await host!.close();
    },
    async restart() {
      host = await make();
    },
    async close() {
      await host!.close().catch(() => {});
      await server.close();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  return out;
}

export interface Shell {
  origin: string;
  clientId: string;
  redirectUri: string;
  /** fetch as the shell's page sends it: with its Origin. */
  fetch: typeof fetch;
  close(): Promise<void>;
}

/** appOS's shell as a host sees it: its client metadata document on an origin of its own. */
export async function startShell(name = "appOS"): Promise<Shell> {
  let origin = "";
  const server: Server = createServer((req, res) => {
    if (req.url === "/oauth-client.json") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          client_id: `${origin}/oauth-client.json`,
          client_name: name,
          client_uri: origin,
          redirect_uris: [`${origin}/connected`],
          dpop_bound_access_tokens: true,
          token_endpoint_auth_method: "none",
        }),
      );
    } else {
      res.statusCode = 404;
      res.end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as { port: number }).port;
  origin = `http://127.0.0.1:${port}`;
  const shellFetch: typeof fetch = (input, init = {}) => {
    const headers = new Headers(init.headers);
    headers.set("origin", origin);
    return fetch(input, { ...init, headers });
  };
  return {
    origin,
    clientId: `${origin}/oauth-client.json`,
    redirectUri: `${origin}/connected`,
    fetch: shellFetch,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** The approve page's form, as a browser on the host's page posts it. */
export async function approve(pageUrl: string, password: string, decision: "approve" | "deny" = "approve", from?: string, cookie?: string): Promise<Response> {
  const sends = cookie ? { cookie } : {};
  const page = await fetch(pageUrl, { redirect: "manual", headers: sends });
  const html = await page.text();
  const id = /name="request" value="([^"]+)"/.exec(html)?.[1];
  if (!id) throw new Error(`no approve form (${page.status}): ${html.slice(0, 300)}`);
  const at = new URL(pageUrl);
  // The Origin a browser sends with the page's own form (Fetch, "append a request `Origin` header"): `null` when the
  // page's referrer policy is no-referrer, so a host that sets it never sees its own origin there.
  const sent = page.headers.get("referrer-policy") === "no-referrer" ? "null" : at.origin;
  return fetch(`${at.origin}/authorize`, {
    method: "POST",
    redirect: "manual",
    headers: { "content-type": "application/x-www-form-urlencoded", origin: from ?? sent, ...sends },
    body: new URLSearchParams({ request: id, password, decision }),
  });
}

export interface SignedIn {
  client: LiveWorkerHostClient;
  token: string;
  key: CryptoKeyPair;
  /** The cookies approving left in that browser: its sign-in on the host's own pages. */
  setCookies: string[];
}

/** The whole sign-in, as appOS's Add account → Custom runs it. */
export async function signIn(host: Host, shell: Shell, password = PASSWORD): Promise<SignedIn> {
  const signInInfo = await discoverHost(host.origin, shell.fetch);
  const { verifier, challenge, state } = await newAuthorization();
  const url = authorizeUrl(signInInfo, { clientId: shell.clientId, redirectUri: shell.redirectUri, challenge, state });
  const res = await approve(url, password);
  if (res.status !== 303) throw new Error(`approve answered ${res.status}: ${await res.text()}`);
  const back = new URL(res.headers.get("location")!);
  if (back.searchParams.get("state") !== state || back.searchParams.get("iss") !== host.origin) throw new Error(`a wrong redirect: ${back}`);
  const key = await newDpopKey();
  const { token } = await redeemCode(
    host.origin,
    { code: back.searchParams.get("code")!, verifier, clientId: shell.clientId, redirectUri: shell.redirectUri, key },
    shell.fetch,
  );
  return { client: new LiveWorkerHostClient({ url: host.origin, token, key }, { fetch: shell.fetch }), token, key, setCookies: res.headers.getSetCookie() };
}

export class CallError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** liveWorker.call(method, ...args), as appOS relays it to the file's host. */
export async function rpc(s: SignedIn, app: HostedApp, id: string, method: string, ...args: unknown[]): Promise<unknown> {
  const res = await s.client.fetch(app, parseLiveWorkerId(id)!, {
    method: "POST",
    path: "/_rpc",
    headers: new Headers({ "content-type": "application/json" }),
    body: new TextEncoder().encode(JSON.stringify({ method, args })).buffer,
  });
  const body = (await res.json()) as { result?: unknown; error?: string; message?: string };
  if (!res.ok) throw new CallError(body.error ?? "?", body.message ?? `status ${res.status}`, res.status);
  return body.result;
}

export async function call(
  s: SignedIn,
  app: HostedApp,
  id: string,
  path: string,
  init: { method?: string; body?: string; headers?: Record<string, string> } = {},
): Promise<Response> {
  return s.client.fetch(app, parseLiveWorkerId(id)!, {
    method: init.method ?? "GET",
    path,
    headers: new Headers(init.headers),
    ...(init.body !== undefined ? { body: new TextEncoder().encode(init.body).buffer } : {}),
  });
}
