// A person's workspace MCP server (docs/oauth.md, "Workspace"; cloud/workspace.ts) on the local cloud stack: one URL,
// <handle>/mcp, signed in through appOS's OAuth like any file, reaching the files the person attached to that agent,
// each at its own /mcp as them. Two files of different apps (the test MCP app, on the MCP SDK's server, and Harvest's
// real backend) are attached and called; a third file is not, and never shows; one person's workspace token reaches
// nobody else's; the meta tools work; Harvest through the workspace answers as through its own /mcp; detaching, the
// file's Share sheet and ending the agent each cut it off. Same stack as mcp.spec.ts.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "vite";
import { Client, StreamableHTTPClientTransport, type CallToolResult } from "@modelcontextprotocol/client";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell, auiToken } from "./client";
import { checkRequest, claimsOf, clientDoc, connect, authorizeQuery, pkce, post, uniq } from "./agent";

const repoRoot = resolve(import.meta.dirname, "../..");
let dir: string;
let notesBackend: string;
let harvestBackend: string;

test.beforeAll(async () => {
  // The test MCP app: one ES module with the SDK inside, as mcp.spec.ts builds it.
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
  notesBackend = (Array.isArray(out) ? out : [out])[0]!.output.find((o) => o.type === "chunk")!.code!;
  // Harvest's real backend, built as its publish builds it (harvest-mcp.spec.ts).
  dir = mkdtempSync(join(tmpdir(), "workspace-mcp-"));
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_VERSION: "0.0.0", APPOS_HARVEST_BUILD: "1", APPOS_HARVEST_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  harvestBackend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

const MCP_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };
const text = (r: CallToolResult) => (r.content as { type: string; text: string }[])[0]!.text;
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as CallToolResult;
const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, text(r)).toBeFalsy();
  return r.structuredContent as any;
};

/** An MCP client at `server` with a token, as a client holds it after signing in. */
async function mcpClient(server: string, access: string) {
  const client = new Client({ name: "workspace-test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(server), { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  return client;
}

/** A person with a handle, signed in to the dashboard. */
async function person(prefix: string) {
  const sub = `${prefix}-${uniq()}`;
  const shell = await Shell.as(sub);
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  return { sub, shell, workspace: `${DASHBOARD}/${sub}`, mcp: `${DASHBOARD}/${sub}/mcp` };
}

/** One file of an app, owned by `shell`'s person, that has run once. */
async function file(shell: Shell, app: { did: string; swbn: Uint8Array; hash: string }, className: string, name: string) {
  const frame = await Frame.open(shell, app, "1.0.0");
  const id = (await frame.json(`/actors/${className}?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  return { frame, id, did: app.did, liveWorker: `/actor/${id}`, name };
}

const workspaceOf = async (shell: Shell) => (await (await shell.fetch("/api/cloud/workspace")).json()) as { address?: string; mcp?: string; agents: { id: string; client: string; name: string; files: { slug: string; app: string; id: string; name: string; role: string; kind: string }[] }[] };
const attach = (shell: Shell, agent: string, f: { did: string; id: string }) => shell.fetch("/api/cloud/workspace/files", post({ agent, app: f.did, id: f.id }));

test("a workspace reaches the files attached to its agent, of any app, and nothing else; one person's never reaches another's", async () => {
  test.setTimeout(120_000);
  const notesApp = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend, appos: { mcp: true } });
  const { mcp: harvestMcp } = JSON.parse(readFileSync(join(repoRoot, "apps/harvest/manifest.json"), "utf8")).appos;
  const harvestApp = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend: harvestBackend, appos: { mcp: harvestMcp } });
  const plainApp = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend });

  const ada = await person("ada");
  const plan = await file(ada.shell, notesApp, "Probe", "Q4 Plan");
  expect((await plan.frame.rpc(plan.liveWorker, "setNote", "ship the workspace")).status).toBe(200);
  const harvest = await file(ada.shell, harvestApp, "Harvest", "Friction");
  expect((await harvest.frame.json(`${harvest.liveWorker}/items`)).status).toBe(200);
  const secret = await file(ada.shell, notesApp, "Probe", "Secret");
  expect((await secret.frame.rpc(secret.liveWorker, "setNote", "not for agents")).status).toBe(200);

  // 1. No token at <handle>/mcp: the standard 401, whose metadata names the workspace's resource and appOS.
  const anon = await fetch(ada.mcp, { method: "POST", headers: MCP_HEADERS, body: "{}" });
  expect(anon.status).toBe(401);
  const prm = `${DASHBOARD}/.well-known/oauth-protected-resource/${ada.sub}/mcp`;
  expect(anon.headers.get("www-authenticate")).toBe(`Bearer resource_metadata="${prm}"`);
  expect(await (await fetch(prm)).json()).toMatchObject({ resource: ada.mcp, authorization_servers: [DASHBOARD] });
  expect(await (await fetch(`${DASHBOARD}/.well-known/oauth-protected-resource/${ada.sub}`)).json()).toMatchObject({ resource: ada.workspace });

  // 2. Ada allows an agent there: the consent page shows her workspace, not a file. Its token is a workspace token.
  const client_id = await clientDoc({}, "Ada's Agent");
  const signedIn = await connect(ada.shell, ada.mcp, client_id);
  expect(signedIn.checked).toMatchObject({ workspace: { owner: ada.sub, path: ada.mcp }, role: "owner", via: "mcp", client: { name: "Ada's Agent" } });
  expect(signedIn.checked.file).toBeUndefined();
  expect(claimsOf(signedIn.access)).toMatchObject({ sub: ada.sub, aud: ada.mcp, client_id, via: "mcp" });
  const listed = await workspaceOf(ada.shell);
  expect(listed).toMatchObject({ address: ada.workspace, mcp: ada.mcp, agents: [{ client: client_id, name: "Ada's Agent", files: [] }] });
  const agent = listed.agents[0]!.id;

  // With nothing attached: the three meta tools, no file.
  const empty = await mcpClient(ada.mcp, signedIn.access);
  expect((await empty.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call"]);
  expect(await ok(empty, "list_files")).toEqual({ files: [] });
  await empty.close();

  // 3. She attaches two files of different apps. A file of an app with no MCP server, and one she has no role in, can't be.
  expect((await attach(ada.shell, agent, plan)).status).toBe(200);
  expect((await attach(ada.shell, agent, harvest)).status).toBe(200);
  const plain = await file(ada.shell, plainApp, "Probe", "Plain");
  expect((await plain.frame.rpc(plain.liveWorker, "setNote", "x")).status).toBe(200);
  const noMcp = await attach(ada.shell, agent, plain);
  expect(noMcp.status).toBe(409);
  expect(await noMcp.json()).toMatchObject({ error: "no-mcp" });
  const bob = await person("bob");
  const bobs = await file(bob.shell, notesApp, "Probe", "Bob's");
  expect((await bobs.frame.rpc(bobs.liveWorker, "setNote", "bob's own")).status).toBe(200);
  expect((await attach(ada.shell, agent, bobs)).status).toBe(404);
  expect((await attach(ada.shell, "nobody-agent0000", plan)).status).toBe(404);
  expect((await workspaceOf(ada.shell)).agents[0]!.files.map((f) => [f.slug, f.kind, f.role])).toEqual([
    ["q4-plan", "Probe", "owner"],
    ["friction", "Harvest", "owner"],
  ]);
  // Each file's Share sheet lists the agent, through the workspace.
  expect((await plan.frame.json(`${plan.liveWorker}/_agents`)).body.agents).toEqual([expect.objectContaining({ client: client_id, workspace: true, resource: ada.mcp, via: "mcp", role: "owner" })]);

  // 4. The agent lists every attached file's tools as <file>.<tool>, and calls each as Ada.
  const client = await mcpClient(ada.mcp, signedIn.access);
  const tools = (await client.listTools()).tools.map((t) => t.name);
  expect(tools).toEqual(["list_files", "describe", "call", "q4-plan.whoami", "friction.post", "friction.list", "friction.mark", "friction.wait_for_events"]);
  expect(JSON.parse(text(await call(client, "q4-plan.whoami")))).toEqual({ caller: { user: ada.sub, roles: ["owner"], role: "owner", via: "mcp" }, note: "ship the workspace" });
  const { id: posted } = await ok(client, "friction.post", { text: "One URL for every file", card: "AUI-497" });
  expect((await ok(client, "friction.list", { card: "AUI-497" })).items.map((i: { id: string }) => i.id)).toEqual([posted]);

  // The meta tools: list_files names them, describe gives one's tools, call runs one by file and tool.
  expect(await ok(client, "list_files")).toEqual({
    files: [
      { file: "q4-plan", name: "Q4 Plan", app: notesApp.did, kind: "Probe", role: "owner" },
      { file: "friction", name: "Friction", app: harvestApp.did, kind: "Harvest", role: "owner" },
    ],
  });
  const described = await ok(client, "describe", { file: "friction" });
  expect(described.tools.map((t: { name: string; tool: string }) => [t.name, t.tool])).toEqual([
    ["friction.post", "post"],
    ["friction.list", "list"],
    ["friction.mark", "mark"],
    ["friction.wait_for_events", "wait_for_events"],
  ]);
  const viaCall = (await call(client, "call", { file: "q4-plan", tool: "whoami" })) as CallToolResult;
  expect(JSON.parse(text(viaCall))).toMatchObject({ note: "ship the workspace" });

  // 5. The file it wasn't given never shows, and nothing reaches it by any name.
  expect(JSON.stringify(await ok(client, "list_files"))).not.toContain("Secret");
  for (const [name, args] of [
    ["secret.whoami", {}],
    ["call", { file: "secret", tool: "whoami" }],
    ["describe", { file: "secret" }],
  ] as const) {
    const r = await call(client, name, args);
    expect(r.isError, name).toBe(true);
    expect(text(r)).not.toContain("not for agents");
  }
  await client.close();

  // 6. One person's workspace token reaches nobody else's: Bob's own works at his, never at Ada's, and Ada's never at his.
  const bobSignedIn = await connect(bob.shell, bob.mcp);
  const bobsClient = await mcpClient(bob.mcp, bobSignedIn.access);
  expect(await ok(bobsClient, "list_files")).toEqual({ files: [] });
  await bobsClient.close();
  for (const [server, access] of [
    [ada.mcp, bobSignedIn.access],
    [bob.mcp, signedIn.access],
  ] as const) {
    const res = await fetch(server, { method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${access}` }, body: "{}" });
    expect(res.status).toBe(401);
    expect(res.headers.get("www-authenticate")).toContain('error="invalid_token"');
  }
  // Bob can't be let into Ada's workspace: the consent page refuses him as for a file not shared with him.
  const { challenge } = await pkce();
  const asked = await checkRequest(bob.shell, authorizeQuery({ client_id: await clientDoc(), resource: ada.mcp, code_challenge: challenge }));
  expect(asked.status).toBe(400);
  expect(asked.body).toMatchObject({ error: "invalid_target" });
  // A workspace token is nothing at a file's address, and a file's token is nothing at the workspace.
  const planAddress = `${DASHBOARD}/${ada.sub}/${encodeURIComponent(plan.name)}`;
  const atFile = await fetch(`${planAddress}/mcp`, { method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${signedIn.access}` }, body: "{}" });
  expect(atFile.status).toBe(401);
  const planToken = (await connect(ada.shell, `${planAddress}/mcp`)).access;
  expect((await fetch(ada.mcp, { method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${planToken}` }, body: "{}" })).status).toBe(401);

  // 7. Detached, a file is gone from the workspace; revoked from its own Share sheet, too. Ending the agent ends its token.
  expect((await ada.shell.fetch("/api/cloud/workspace/files", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent, app: plan.did, id: plan.id }) })).status).toBe(200);
  // Its linked grant went with it: the file's own token's grant stays.
  expect(((await plan.frame.json(`${plan.liveWorker}/_agents`)).body.agents as { workspace?: boolean }[]).map((a) => a.workspace === true)).toEqual([false]);
  const linked = ((await harvest.frame.json(`${harvest.liveWorker}/_agents`)).body.agents as { id: string; workspace?: boolean }[]).find((a) => a.workspace)!;
  expect((await harvest.frame.json(`${harvest.liveWorker}/_agents`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: linked.id }) })).status).toBe(200);
  const after = await mcpClient(ada.mcp, signedIn.access);
  expect(await ok(after, "list_files")).toEqual({ files: [] });
  expect((await after.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call"]);
  expect((await call(after, "friction.list")).isError).toBe(true);
  await after.close();
  expect((await workspaceOf(ada.shell)).agents[0]!.files).toEqual([]);
  expect((await ada.shell.fetch("/api/cloud/workspace/agents", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: agent }) })).status).toBe(200);
  expect((await fetch(ada.mcp, { method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${signedIn.access}` }, body: "{}" })).status).toBe(401);
  expect((await workspaceOf(ada.shell)).agents).toEqual([]);
});

test("a link its workspace couldn't end on the file (detached, or the agent ended, while the file didn't answer) comes off the file's Share sheet", async () => {
  test.setTimeout(90_000);
  const notesApp = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend, appos: { mcp: true } });
  const ada = await person("ada");
  const plan = await file(ada.shell, notesApp, "Probe", "Plan");
  expect((await plan.frame.rpc(plan.liveWorker, "setNote", "x")).status).toBe(200);
  // The file's own agent, beside the workspace's: its grant stays throughout.
  const own = await connect(ada.shell, `${DASHBOARD}/${ada.sub}/${encodeURIComponent(plan.name)}/mcp`);
  await connect(ada.shell, ada.mcp);
  const agent = (await workspaceOf(ada.shell)).agents[0]!.id;
  const listed = async () => ((await plan.frame.json(`${plan.liveWorker}/_agents`)).body.agents as { workspace?: boolean }[]).map((a) => a.workspace === true);
  const json = { "content-type": "application/json" };
  // Tests only: `unreachable` detaches as when the file's runner doesn't answer, so the grant linked there stays.
  const detachUnreached = () => ada.shell.fetch("/api/cloud/workspace/files", { method: "DELETE", headers: json, body: JSON.stringify({ agent, app: plan.did, id: plan.id, unreachable: true }) });
  /** Past APPOS_TEST_LINK_SETTLE_MS (1 s; production: a minute), when a link may be swept. */
  const settle = () => new Promise((r) => setTimeout(r, 1500));

  // Detached: the workspace has nothing attached, so the file's next listing ends the link left there.
  expect((await attach(ada.shell, agent, plan)).status).toBe(200);
  expect((await detachUnreached()).status).toBe(200);
  await settle();
  expect(await listed()).toEqual([false]);
  // Attached again, the new link hangs on the attachment and stays, however old.
  expect((await attach(ada.shell, agent, plan)).status).toBe(200);
  await settle();
  expect(await listed()).toEqual([false, true]);
  // The agent ended, attached, while the file didn't answer (`unreachable` again): its link is left there, the same.
  expect((await ada.shell.fetch("/api/cloud/workspace/agents", { method: "DELETE", headers: json, body: JSON.stringify({ id: agent, unreachable: true }) })).status).toBe(200);
  await settle();
  expect(await listed()).toEqual([false]);
  // Only the dead links went: the file's own agent still gets in.
  const mcp = await fetch(`${DASHBOARD}/${ada.sub}/${encodeURIComponent(plan.name)}/mcp`, {
    method: "POST",
    headers: { ...MCP_HEADERS, authorization: `Bearer ${own.access}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } } }),
  });
  expect(mcp.status).toBe(200);
});

test("Harvest through the workspace answers as through its own /mcp; a viewer's agent reads and can't post", async () => {
  test.setTimeout(120_000);
  const { mcp: harvestMcp } = JSON.parse(readFileSync(join(repoRoot, "apps/harvest/manifest.json"), "utf8")).appos;
  const harvestApp = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend: harvestBackend, appos: { mcp: harvestMcp } });
  const owner = await person("owner");
  const inbox = await file(owner.shell, harvestApp, "Harvest", "Inbox");
  expect((await inbox.frame.json(`${inbox.liveWorker}/items`)).status).toBe(200);
  const own = `${DASHBOARD}/${owner.sub}/Inbox/mcp`;

  // The same person, the same file, once at its own /mcp and once through the workspace.
  const direct = await mcpClient(own, (await connect(owner.shell, own)).access);
  const signedIn = await connect(owner.shell, owner.mcp);
  const agent = (await workspaceOf(owner.shell)).agents[0]!.id;
  expect((await attach(owner.shell, agent, inbox)).status).toBe(200);
  const through = await mcpClient(owner.mcp, signedIn.access);

  const directTools = (await direct.listTools()).tools;
  const throughTools = (await through.listTools()).tools.filter((t) => t.name.startsWith("inbox."));
  // The same tools, each named for the file and its description led by it.
  expect(throughTools).toEqual(directTools.map((t) => ({ ...t, name: `inbox.${t.name}`, description: `[inbox] From the file "Inbox" (Harvest) in your workspace. ${t.description}` })));

  const { id: first } = await ok(through, "inbox.post", { text: "through the workspace", card: "AUI-497" });
  const { id: second } = await ok(direct, "post", { text: "at its own /mcp", card: "AUI-497" });
  const listedThrough = await ok(through, "inbox.list", { card: "AUI-497" });
  const listedDirect = await ok(direct, "list", { card: "AUI-497" });
  expect(listedThrough).toEqual(listedDirect);
  expect(listedThrough.items.map((i: { id: string }) => i.id)).toEqual([second, first]);
  expect(await ok(through, "inbox.mark", { id: first, status: "fixed", note: "Reached through <handle>/mcp.", links: ["AUI-497"] })).toEqual({ id: first, status: "fixed" });
  expect((await ok(direct, "list", { status: "fixed" })).items.map((i: { id: string }) => i.id)).toEqual([first]);
  // A refusal reads the same either way.
  const badThrough = await call(through, "inbox.mark", { id: "h_nothing", status: "park", note: "Later." });
  const badDirect = await call(direct, "mark", { id: "h_nothing", status: "park", note: "Later." });
  expect([badThrough.isError, text(badThrough)]).toEqual([badDirect.isError, text(badDirect)]);
  await direct.close();
  await through.close();

  // A viewer attaches the owner's file to her own workspace's agent: she reads, and Harvest refuses her post there as
  // at its own /mcp, since the file's own checks apply to every forward.
  const vera = await person("vera");
  expect((await inbox.frame.json(`${inbox.liveWorker}/_members`, post({ user: vera.sub, role: "viewer" }))).status).toBe(200);
  const veraIn = await connect(vera.shell, vera.mcp);
  const veraAgent = (await workspaceOf(vera.shell)).agents[0]!.id;
  expect((await attach(vera.shell, veraAgent, inbox)).status).toBe(200);
  expect((await workspaceOf(vera.shell)).agents[0]!.files.map((f) => [f.slug, f.role])).toEqual([["inbox", "viewer"]]);
  const viewer = await mcpClient(vera.mcp, veraIn.access);
  expect(await ok(viewer, "list_files")).toEqual({ files: [{ file: "inbox", name: "Inbox", app: harvestApp.did, kind: "Harvest", role: "viewer" }] });
  expect((await ok(viewer, "inbox.list")).items.map((i: { id: string }) => i.id)).toEqual([second, first]);
  const refused = await call(viewer, "inbox.post", { text: "Mine" });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toBe("Only the file's owner and editors post here.");
  // Removed from the file, she loses it from her workspace at once.
  expect((await inbox.frame.json(`${inbox.liveWorker}/_members`, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: vera.sub }) })).status).toBe(200);
  expect(await ok(viewer, "list_files")).toEqual({ files: [] });
  expect((await call(viewer, "inbox.list")).isError).toBe(true);
  await viewer.close();
});

test("GET <workspace>/agent says where its MCP server is, for a token for the workspace; one for …/mcp covers /mcp alone", async () => {
  test.setTimeout(60_000);
  const ada = await person("ada");
  const signedOut = await fetch(`${ada.workspace}/agent`);
  expect(signedOut.status).toBe(401);
  const whole = await connect(ada.shell, ada.workspace);
  expect(whole.checked).toMatchObject({ workspace: { owner: ada.sub, path: ada.workspace } });
  const agentRes = await fetch(`${ada.workspace}/agent`, { headers: { authorization: `Bearer ${whole.access}` } });
  expect(agentRes.status).toBe(200);
  expect(await agentRes.json()).toEqual({ surface: "mcp", mcp: ada.mcp });
  // The same token reaches the MCP server it names.
  const client = await mcpClient(ada.mcp, whole.access);
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call"]);
  await client.close();
  const mcpOnly = await connect(ada.shell, ada.mcp);
  expect((await fetch(`${ada.workspace}/agent`, { headers: { authorization: `Bearer ${mcpOnly.access}` } })).status).toBe(401);
  // Other spellings and paths under the workspace are nobody's.
  for (const p of ["/MCP", "/mcp/x", "/agent/x", "/files"]) {
    expect((await fetch(`${ada.workspace}${p}`, { method: "POST", headers: { ...MCP_HEADERS, authorization: `Bearer ${whole.access}` }, body: "{}" })).status, p).toBe(401);
  }
  // A refresh keeps it a workspace token for the same resource; revoking it (RFC 7009) ends it.
  const refreshed = await fetch(`${DASHBOARD}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: whole.refresh, client_id: whole.client_id }).toString(),
  });
  expect(refreshed.status).toBe(200);
  const next = (await refreshed.json()) as { access_token: string; refresh_token: string };
  expect(claimsOf(next.access_token)).toMatchObject({ sub: ada.sub, aud: ada.workspace });
  const revoked = await fetch(`${DASHBOARD}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token: next.refresh_token, client_id: whole.client_id }).toString(),
  });
  expect(revoked.status).toBe(200);
  expect((await fetch(`${ada.workspace}/agent`, { headers: { authorization: `Bearer ${next.access_token}` } })).status).toBe(401);
});

test("no appOS token in an Authorization header reaches app code: a workspace or app token as git's password at an open-web repository is refused, never echoed", async () => {
  test.setTimeout(90_000);
  // Mallory's file, open to the web: the probe backend echoes the Authorization it gets at git's routes.
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", appos: { openWeb: { maxBody: 65536 } } });
  const mallory = await person("mallory");
  const repo = await file(mallory.shell, app, "Probe", `Repo ${uniq()}`);
  expect((await repo.frame.json(`${repo.liveWorker}/claims`)).status).toBe(200);
  expect((await repo.frame.json(`${repo.liveWorker}/_openweb`, post({ open: true }))).status).toBe(200);
  const refs = `${DASHBOARD}/${mallory.sub}/${encodeURIComponent(repo.name)}.git/info/refs?service=git-upload-pack`;

  // Ada's workspace token, an app token of hers, and her token for a file of her own.
  const ada = await person("ada");
  const workspaceToken = (await connect(ada.shell, ada.mcp)).access;
  const appToken = await ada.shell.appToken(app.did);
  const mcpApp = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend, appos: { mcp: true } });
  const plan = await file(ada.shell, mcpApp, "Probe", "Plan");
  expect((await plan.frame.rpc(plan.liveWorker, "setNote", "x")).status).toBe(200);
  const fileToken = (await connect(ada.shell, `${DASHBOARD}/${ada.sub}/Plan`)).access;
  const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;

  // Her accounts access token, as a device-login CLI holds it (an at+jwt from accounts, not one of appOS's types).
  const accountsToken = await auiToken(ada.sub);
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const b64url = (s: string) => Buffer.from(s).toString("base64url");
  const cases: [string, RequestInit, string, string][] = [
    ["workspace token as the password", { headers: { authorization: basic("x", workspaceToken) } }, refs, workspaceToken],
    ["workspace token as the user", { headers: { authorization: basic(workspaceToken, "x") } }, refs, workspaceToken],
    ["app token as the password", { headers: { authorization: basic("x", appToken) } }, refs, appToken],
    ["accounts token as the password", { headers: { authorization: basic("x", accountsToken) } }, refs, accountsToken],
    ["accounts token as a bearer", { headers: { authorization: `Bearer ${accountsToken}` } }, refs, accountsToken],
    ["file token for another file", { headers: { authorization: basic("appos", fileToken) } }, refs, fileToken],
    ["workspace token under another scheme", { headers: { authorization: `Token ${workspaceToken}` } }, refs, workspaceToken],
    ["workspace token as a bearer", { headers: { authorization: `Bearer ${workspaceToken}` } }, refs, workspaceToken],
    ["scheme-less", { headers: { authorization: workspaceToken } }, refs, workspaceToken],
    // The re-review's shapes: each got the token to the app before.
    ["a tab for the space", { headers: { authorization: `Basic\t${b64(`x:${workspaceToken}`)}` } }, refs, workspaceToken],
    ["two headers, Basic first", { headers: [["authorization", basic("git", "pw")], ["authorization", `Bearer ${workspaceToken}`]] }, refs, workspaceToken],
    ["two headers, both Basic", { headers: [["authorization", basic("git", "pw")], ["authorization", basic("x", workspaceToken)]] }, refs, workspaceToken],
    ["`Bearer <token>` as the Basic password", { headers: { authorization: basic("x", `Bearer ${workspaceToken}`) } }, refs, workspaceToken],
    ["Basic in base64url", { headers: { authorization: `Basic ${b64url(`x:${workspaceToken}`)}` } }, refs, workspaceToken],
    ["access_token in the query", {}, `${refs}&access_token=${workspaceToken}`, workspaceToken],
    ["an app token in the query, percent-encoded", {}, `${refs}&t=${encodeURIComponent(appToken).replace(/\./g, "%2E")}`, appToken],
    ["a token in another header", { headers: { "x-api-key": workspaceToken } }, refs, workspaceToken],
  ];
  for (const [label, init, url, token] of cases) {
    const res = await fetch(url, init);
    const body = await res.text();
    expect(res.status, label).toBe(401);
    expect(res.headers.get("www-authenticate"), label).toContain('error="invalid_token"');
    for (const form of [token, b64(`x:${token}`), b64url(`x:${token}`), b64(`x:Bearer ${token}`)]) expect(body, label).not.toContain(form.slice(-24));
  }
  // The workspace still answers that token at its own address: it was refused at Mallory's, not spent.
  const client = await mcpClient(ada.mcp, workspaceToken);
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call"]);
  await client.close();
  // A Basic login of the app's own still reaches it, as git's clients send one: a password, a CodeStorage-style git
  // token, or a JWT some other issuer signed.
  const foreignJwt = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: "https://idp.example", sub: "git" }))}.c2lnbmF0dXJl`;
  for (const password of ["the-apps-own-password", "cs_9f8e7d6c5b4a39281706f5e4d3c2b1a0", foreignJwt]) {
    const own = await fetch(refs, { headers: { authorization: basic("git", password) } });
    expect(own.status, password).toBe(200);
    expect(((await own.json()) as { auth: string }).auth).toBe(basic("git", password));
  }
});

test("a file whose answer streams past the cap fails the call at once, naming the file, and the workspace goes on", async () => {
  test.setTimeout(90_000);
  const ada = await person("ada");
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend, appos: { mcp: true } });
  const flood = await file(ada.shell, app, "Probe", "Flood");
  expect((await flood.frame.rpc(flood.liveWorker, "setFlood", true)).status).toBe(200);
  const calm = await file(ada.shell, app, "Probe", "Calm");
  expect((await calm.frame.rpc(calm.liveWorker, "setNote", "still here")).status).toBe(200);
  const signedIn = await connect(ada.shell, ada.mcp);
  const agent = (await workspaceOf(ada.shell)).agents[0]!.id;
  for (const f of [flood, calm]) expect((await attach(ada.shell, agent, f)).status).toBe(200);
  const client = await mcpClient(ada.mcp, signedIn.access);
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["list_files", "describe", "call", "flood.whoami", "flood.flood", "calm.whoami"]);
  const started = Date.now();
  const r = await call(client, "flood.flood");
  // Well inside the call's 5 minutes: the cap trips and the call fails there.
  expect(Date.now() - started).toBeLessThan(30_000);
  expect(r.isError).toBe(true);
  expect(text(r)).toBe("flood answered more than 2 MB, which the workspace doesn't relay. Ask it for less.");
  expect(JSON.parse(text(await call(client, "calm.whoami")))).toMatchObject({ note: "still here" });
  await client.close();
});

test("a CLI on its device login reaches the person's workspace at /api/cloud/cli/workspace, never from a page", async () => {
  test.setTimeout(60_000);
  const ada = await person("ada");
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", backend: notesBackend, appos: { mcp: true } });
  const plan = await file(ada.shell, app, "Probe", "Plan");
  expect((await plan.frame.rpc(plan.liveWorker, "setNote", "from the CLI")).status).toBe(200);
  const signedIn = await connect(ada.shell, ada.mcp);
  const bearer = { authorization: `Bearer ${await auiToken(ada.sub)}` };
  const listed = await fetch(`${DASHBOARD}/api/cloud/cli/workspace`, { headers: bearer });
  expect(listed.status).toBe(200);
  const body = (await listed.json()) as { address: string; mcp: string; agents: { id: string; files: unknown[] }[] };
  expect(body).toMatchObject({ address: ada.workspace, mcp: ada.mcp, agents: [{ files: [] }] });
  const agent = body.agents[0]!.id;
  const attached = await fetch(`${DASHBOARD}/api/cloud/cli/workspace/files`, { method: "POST", headers: { ...bearer, "content-type": "application/json" }, body: JSON.stringify({ agent, app: app.did, id: plan.id }) });
  expect(attached.status).toBe(200);
  const client = await mcpClient(ada.mcp, signedIn.access);
  expect(JSON.parse(text(await call(client, "plan.whoami")))).toMatchObject({ note: "from the CLI" });
  await client.close();
  const detached = await fetch(`${DASHBOARD}/api/cloud/cli/workspace/files`, { method: "DELETE", headers: { ...bearer, "content-type": "application/json" }, body: JSON.stringify({ agent, app: app.did, id: plan.id }) });
  expect(detached.status).toBe(200);
  // Signed out, and from a page: refused.
  expect((await fetch(`${DASHBOARD}/api/cloud/cli/workspace`)).status).toBe(401);
  expect((await fetch(`${DASHBOARD}/api/cloud/cli/workspace`, { headers: { ...bearer, origin: DASHBOARD } })).status).toBe(403);
});
