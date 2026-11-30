// Harvest's MCP server (apps/harvest/backend/src/mcp.ts) on the local cloud stack: the real backend, a Harvest file at its
// address, and the MCP TypeScript SDK v2's client signed in to it through appOS's OAuth (docs/oauth.md; the person
// consents through the consent page's API, headlessly). The agent lists the tools, waits for `posted` while another of
// the owner's agents posts, posts, lists with whole texts, and marks. A viewer's agent reads but can't write. Same stack
// as harvest-api.spec.ts.
import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { DASHBOARD, makeApp, newSigner } from "./apps";
import { Frame, Shell } from "./client";
import { connect, post, uniq } from "./agent";

const repoRoot = resolve(import.meta.dirname, "../..");
let dir: string;
let backend: string;

test.beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "harvest-mcp-"));
  // The real backend module, built as the app's publish builds it.
  const built = join(dir, "dist");
  const env = { ...process.env, INIT_CWD: repoRoot, APPOS_HARVEST_VERSION: "0.0.0", APPOS_HARVEST_BUILD: "1", APPOS_HARVEST_OUT: built };
  execFileSync(process.execPath, [join(repoRoot, "node_modules/vite/bin/vite.js"), "build", "--bypass-lock", "-c", "apps/harvest/vite.config.ts", "--logLevel", "warn"], { cwd: repoRoot, env });
  backend = readFileSync(join(built, "backend.js"), "utf8");
});
test.afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Result = { content: unknown; isError?: boolean; structuredContent?: any };
const text = (r: Result) => (r.content as { type: string; text: string }[])[0]!.text;
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, text(r)).toBeFalsy();
  return r.structuredContent;
};

/** An MCP client at `server` with an appOS file token, as a client holds it after signing in. */
async function agent(server: URL, access: string) {
  const client = new Client({ name: "harvest-test-agent", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(server, { requestInit: { headers: { authorization: `Bearer ${access}` } } }));
  return client;
}

test("an agent signed in to a Harvest file lists, posts, marks and hears posted", async () => {
  test.setTimeout(90_000);
  // Its manifest's appos.mcp: the platform serves /mcp only for a build that declares it.
  const { mcp } = JSON.parse(readFileSync(join(repoRoot, "apps/harvest/manifest.json"), "utf8")).appos;
  const app = await makeApp({ signer: await newSigner(), version: "1.0.0", name: "Harvest", classes: ["Harvest"], backend, appos: { mcp } });
  const sub = `harvest-${uniq()}`;
  const shell = await Shell.as(sub);
  const owner = await Frame.open(shell, app, "1.0.0");
  const name = `Harvest ${uniq()}`;
  const id = (await owner.json(`/actors/Harvest?name=${encodeURIComponent(name)}`, { method: "POST" })).body.id as string;
  const file = `/actor/${id}`;
  // The file runs once (its first call starts it).
  expect((await owner.json(`${file}/items`)).status).toBe(200);
  expect((await (await shell.fetch("/api/cloud/actors")).json()).handle).toBe(sub);
  const server = new URL(`${DASHBOARD}/${sub}/${encodeURIComponent(name)}/mcp`);

  // The owner's agent: consent, then the MCP server at the file's address.
  const { access } = await connect(shell, server.href);
  const client = await agent(server, access);
  expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
  expect((await client.listTools()).tools.map((t) => t.name)).toEqual(["post", "list", "mark", "wait_for_events"]);

  // posted: another of the owner's agents (another MCP session) posts, which wakes a waiting agent.
  const waiting = ok(client, "wait_for_events", { names: ["posted"] });
  await new Promise((r) => setTimeout(r, 500));
  const log = `A long log\n${"line of the log\n".repeat(400)}`;
  const another = await agent(server, access);
  const { id: otherId } = await ok(another, "post", { text: log, card: "AUI-420", repo: "assistant-ui/appOS" });
  await another.close();
  const first = (await waiting) as { events: { name: string; data: any }[]; cursor: string };
  expect(first.events).toHaveLength(1);
  expect(first.events[0]).toMatchObject({ name: "posted", data: { id: otherId, status: "new", card: "AUI-420", repo: "assistant-ui/appOS", size: log.length } });

  // post, then the next posted from the cursor.
  const { id: idea } = await ok(client, "post", { text: "Harvest needs an MCP server", card: "AUI-420" });
  const second = (await ok(client, "wait_for_events", { cursor: first.cursor })) as { events: { data: any }[] };
  expect(second.events.map((e) => e.data.id)).toEqual([idea]);

  // list: both, newest first, the long log whole.
  const listed = (await ok(client, "list", { card: "AUI-420" })) as { items: any[]; next?: number };
  expect(listed.items.map((i) => [i.id, i.status])).toEqual([
    [idea, "new"],
    [otherId, "new"],
  ]);
  expect(listed.items[1].text).toBe(log);

  // mark: fixed with its PR; invalid with a reason. The page sees the marks.
  expect(await ok(client, "mark", { id: idea, status: "fixed", note: "Served at the file's /mcp.", links: ["assistant-ui/appOS#1", "AUI-420"] })).toEqual({ id: idea, status: "fixed" });
  expect(await ok(client, "mark", { id: otherId, status: "invalid", note: "A test log." })).toEqual({ id: otherId, status: "invalid" });
  expect((await ok(client, "list", { status: "new" })).items).toEqual([]);
  const page = (await owner.json(`${file}/items`)).body as { items: { id: string; state: string; mark?: unknown }[] };
  expect(page.items.find((i) => i.id === idea)).toMatchObject({ state: "fixed", mark: { note: "Served at the file's /mcp.", links: ["assistant-ui/appOS#1", "AUI-420"] } });
  await client.close();

  // A viewer's agent reads, and can't post or mark.
  const vera = `vera-${uniq()}`;
  expect((await owner.json(`${file}/_members`, post({ user: vera, role: "viewer" }))).status).toBe(200);
  const viewer = await agent(server, (await connect(await Shell.as(vera), server.href)).access);
  expect((await ok(viewer, "list")).items.map((i: { id: string }) => i.id)).toEqual([idea, otherId]);
  const refused = await call(viewer, "post", { text: "Mine" });
  expect(refused.isError).toBe(true);
  expect(text(refused)).toBe("Only the file's owner and editors post here.");
  await viewer.close();

  // No token: appOS's 401 before the app, as at any address.
  const anon = await fetch(server, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" });
  expect(anon.status).toBe(401);
  expect(anon.headers.get("www-authenticate")).toContain("resource_metadata=");
});
