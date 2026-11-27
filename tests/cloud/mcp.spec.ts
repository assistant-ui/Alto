// An MCP client end to end (docs/oauth.md): the MCP TypeScript SDK v2's client, with version negotiation on auto,
// against a test app whose LiveWorker serves MCP at /mcp with the SDK's server. Its first request gets appOS's 401; it
// discovers the resource's and appOS's metadata, signs in with a client metadata document, the person consents (here
// through the consent page's API, headlessly), and it calls a tool as that person. The same tokens are refused on
// another file, where the SDK starts over and asks for consent again. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { build } from "vite";
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { DASHBOARD } from "./apps";
import { Shell } from "./client";
import { REDIRECT, checkRequest, clientDoc, decide, ownedFile, post } from "./agent";

let backend: string;
test.beforeAll(async () => {
  // One ES module with the SDK inside, as an app's backend must be: only cloudflare:* stays outside.
  const out = (await build({
    configFile: false,
    logLevel: "warn",
    define: { "process.env.NODE_ENV": JSON.stringify("production") },
    build: {
      write: false,
      target: "es2022",
      minify: false,
      lib: { entry: resolve(import.meta.dirname, "mcp-app/backend.ts"), formats: ["es"], fileName: () => "backend.js" },
      rollupOptions: { external: [/^cloudflare:/, /^node:/] },
    },
  })) as { output: { type: string; code?: string }[] }[] | { output: { type: string; code?: string }[] };
  const outputs = Array.isArray(out) ? out : [out];
  backend = outputs[0]!.output.find((o) => o.type === "chunk")!.code!;
});

/** An MCP client's OAuth state, in memory, as a CLI would keep it on disk. */
function memoryProvider(clientMetadataUrl: string): OAuthClientProvider & { authorizationUrl?: URL } {
  let info: Parameters<NonNullable<OAuthClientProvider["saveClientInformation"]>>[0] | undefined;
  let tokens: Parameters<OAuthClientProvider["saveTokens"]>[0] | undefined;
  let verifier = "";
  const provider: OAuthClientProvider & { authorizationUrl?: URL } = {
    get redirectUrl() {
      return REDIRECT;
    },
    clientMetadataUrl,
    get clientMetadata() {
      return { client_name: "Test Agent", redirect_uris: [REDIRECT], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
    },
    clientInformation: () => info,
    saveClientInformation: (i) => {
      info = i;
    },
    tokens: () => tokens,
    saveTokens: (t) => {
      tokens = t;
    },
    redirectToAuthorization: (url) => {
      provider.authorizationUrl = url;
    },
    saveCodeVerifier: (v) => {
      verifier = v;
    },
    codeVerifier: () => verifier,
  };
  return provider;
}

const newClient = () => new Client({ name: "appos-test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });

test("an MCP client gets the 401, discovers appOS, signs in with its metadata document, consents, and calls a tool", async () => {
  test.setTimeout(60_000);
  const { address, owner, liveWorker, sub } = await ownedFile({}, backend);
  expect((await owner.rpc(liveWorker, "setNote", "hello from the file")).status).toBe(200);
  const bob = `bob-${Math.random().toString(36).slice(2, 8)}`;
  await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
  const bobShell = await Shell.as(bob);

  const client_id = await clientDoc({}, "Test Agent");
  const provider = memoryProvider(client_id);
  const server = new URL(`${address}/mcp`);

  // 1. No token: the SDK reads the 401, finds appOS, and sends the person to consent.
  await expect(newClient().connect(new StreamableHTTPClientTransport(server, { authProvider: provider }))).rejects.toBeInstanceOf(UnauthorizedError);
  const authUrl = provider.authorizationUrl!;
  expect(authUrl.origin + authUrl.pathname).toBe(`${DASHBOARD}/oauth/authorize`);
  expect(Object.fromEntries(authUrl.searchParams)).toMatchObject({ client_id, resource: server.href, code_challenge_method: "S256", response_type: "code" });

  // 2. The person (Bob, an editor) allows it on the consent page.
  const checked = await checkRequest(bobShell, authUrl.search);
  expect(checked.status, JSON.stringify(checked.body)).toBe(200);
  expect(checked.body).toMatchObject({ client: { name: "Test Agent", kind: "cimd" }, role: "editor", via: "mcp" });
  const back = await decide(bobShell, checked.body.request, true);
  expect(back.searchParams.get("iss")).toBe(DASHBOARD);

  // 3. The SDK checks iss and redeems the code; then it connects and calls the tool as Bob.
  const transport = new StreamableHTTPClientTransport(server, { authProvider: provider });
  await transport.finishAuth(back.searchParams);
  const client = newClient();
  await client.connect(transport);
  const tools = await client.listTools();
  expect(tools.tools.map((t) => t.name)).toContain("whoami");
  const result = await client.callTool({ name: "whoami", arguments: {} });
  const said = JSON.parse((result.content as { type: string; text: string }[])[0]!.text);
  expect(said).toEqual({ caller: { user: bob, roles: ["editor"], role: "editor", via: "mcp" }, note: "hello from the file" });
  await client.close();

  // 4. Another file (the same owner's, same app, Bob an editor there too): the token is nothing there. The SDK then
  // tries its refresh token for that resource, and appOS refuses that as well (invalid_target): the grant is for the
  // first file only.
  const other = (await owner.json(`/actors/Probe?name=Elsewhere`, { method: "POST" })).body.id as string;
  expect((await owner.json(`/actor/${other}/_members`, post({ user: bob, role: "editor" }))).status).toBe(200);
  const elsewhere = new URL(`${DASHBOARD}/${sub}/Elsewhere/mcp`);
  const access = (await provider.tokens())!.access_token;
  const direct = await fetch(elsewhere, { method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  expect(direct.status).toBe(401);
  expect(direct.headers.get("www-authenticate")).toContain('error="invalid_token"');
  await expect(newClient().connect(new StreamableHTTPClientTransport(elsewhere, { authProvider: provider }))).rejects.toThrow(/consented/);
});
