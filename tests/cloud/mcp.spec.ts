// An MCP client end to end (docs/oauth.md): the MCP TypeScript SDK v2's client, with version negotiation on auto,
// against a test app that declares appos.mcp, so the platform hands each file's /mcp to its LiveWorker's onMcp (the
// SDK's server). Its first request gets appOS's 401; it discovers the resource's and appOS's metadata, signs in with a
// client metadata document, the person consents (here through the consent page's API, headlessly), and it calls a
// tool as that person. The same tokens are refused on another file, where the SDK starts over and asks for consent
// again; that file's own token reaches its own server. GET …/agent says where the server is; an app that doesn't
// declare appos.mcp has no /mcp. Same stack as api.spec.ts.
import { expect, test } from "@playwright/test";
import { resolve } from "node:path";
import { build } from "vite";
import { Client, StreamableHTTPClientTransport, UnauthorizedError, type OAuthClientProvider } from "@modelcontextprotocol/client";
import { DASHBOARD } from "./apps";
import { Shell } from "./client";
import { REDIRECT, checkRequest, clientDoc, connect, decide, ownedFile, post } from "./agent";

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
  const { address, owner, liveWorker, sub } = await ownedFile({ mcp: true }, backend);
  expect((await owner.rpc(liveWorker, "setNote", "hello from the file")).status).toBe(200);
  const bob = `bob-${Math.random().toString(36).slice(2, 8)}`;
  await owner.json(`${liveWorker}/_members`, post({ user: bob, role: "editor" }));
  const bobShell = await Shell.as(bob);

  const client_id = await clientDoc({}, "Test Agent");
  const provider = memoryProvider(client_id);
  const server = new URL(`${address}/mcp`);

  // 1. No token: the standard 401, pointing at the resource's metadata, which names appOS. The SDK reads it, finds
  // appOS, and sends the person to consent.
  const anon = await fetch(server, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  expect(anon.status).toBe(401);
  const prm = `${DASHBOARD}/.well-known/oauth-protected-resource${server.pathname}`;
  expect(anon.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${prm}"`);
  expect(await (await fetch(prm)).json()).toMatchObject({ resource: server.href, authorization_servers: [DASHBOARD] });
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

  // 5. Served per file: that file's own token reaches its own server, with its own note.
  expect((await owner.rpc(`/actor/${other}`, "setNote", "the other file")).status).toBe(200);
  const theirs = await connect(bobShell, elsewhere.href);
  const there = newClient();
  await there.connect(new StreamableHTTPClientTransport(elsewhere, { requestInit: { headers: { authorization: `Bearer ${theirs.access}` } } }));
  const saidThere = JSON.parse(((await there.callTool({ name: "whoami", arguments: {} })).content as { text: string }[])[0]!.text);
  expect(saidThere).toEqual({ caller: { user: bob, roles: ["editor"], role: "editor", via: "mcp" }, note: "the other file" });
  await there.close();
});

/** A GET at `url` with an agent's token (none: signed out). */
const getAs = (url: string, access?: string) => fetch(url, { headers: access ? { authorization: `Bearer ${access}` } : {} });

test("GET …/agent says where a file's MCP server is; an app that doesn't declare appos.mcp has none", async () => {
  test.setTimeout(60_000);
  const declared = await ownedFile({ mcp: true }, backend);
  // Its first call starts it (an agent never starts a file).
  expect((await declared.owner.rpc(declared.liveWorker, "setNote", "declared")).status).toBe(200);
  const signedOut = await getAs(`${declared.address}/agent`);
  expect(signedOut.status).toBe(401);
  expect(signedOut.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${DASHBOARD}/.well-known/oauth-protected-resource${new URL(`${declared.address}/agent`).pathname}"`);
  const file = await connect(declared.shell, declared.address);
  const agent = await getAs(`${declared.address}/agent`, file.access);
  expect(agent.status).toBe(200);
  expect(await agent.json()).toEqual({ surface: "mcp", mcp: `${declared.address}/mcp` });
  // A token for the MCP server is for that and what is under it, not the file's other paths.
  const mcpOnly = await connect(declared.shell, `${declared.address}/mcp`);
  expect((await getAs(`${declared.address}/agent`, mcpOnly.access)).status).toBe(401);

  // The same backend without appos.mcp: /mcp is the platform's and answers nothing; /agent is the app's own path.
  const plain = await ownedFile({}, backend);
  expect((await plain.owner.rpc(plain.liveWorker, "setNote", "plain")).status).toBe(200);
  const token = (await connect(plain.shell, plain.address)).access;
  const mcp = await fetch(`${plain.address}/mcp`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  expect(mcp.status).toBe(404);
  expect(await mcp.json()).toMatchObject({ error: "no-mcp" });
  expect(await (await getAs(`${plain.address}/agent`, token)).json()).toEqual({ path: "/agent" });
});
