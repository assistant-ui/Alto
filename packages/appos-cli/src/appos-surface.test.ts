// How appos reaches a file of any app (surface.ts, mcp-app.ts): `appos attach` reads GET <file>/agent; a file on MCP
// is kept by its app's name and its tools run as `appos <name> <tool> --<arg> <value>`, on MCP's own server SDK here,
// behind a host on this machine that checks the CLI's app token as the cloud does. A board stays the Board module's.
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { after, before, test } from "node:test";
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";
import { appos } from "./appos.js";
import { saveToken } from "./auth.js";
import { argumentsOf, toolsText } from "./mcp-app.js";
import { commandOf, files, lookupFile, surfaceOf } from "./surface.js";

const HARVEST = "did:web:assistant-ui.com:apps:harvest";
const TOKEN = "app-token-1";
let server: Server;
let origin = "";
const seen: { path: string; auth?: string }[] = [];
const posted: unknown[] = [];

/** One file's MCP server, as an app writes it: two tools. */
const mcp = createMcpHandler(() => {
  const s = new McpServer({ name: "harvest-test", version: "1.0.0" });
  s.registerTool("list", { description: "What was posted\nmore lines" }, async () => ({ content: [{ type: "text", text: JSON.stringify(posted) }] }));
  s.registerTool(
    "post",
    { description: "Post a note", inputSchema: z.object({ text: z.string(), weight: z.number().optional(), urgent: z.boolean().optional(), tags: z.array(z.string()).optional() }) },
    async (args) => {
      posted.push(args);
      return { content: [{ type: "text", text: `posted ${(args as { text: string }).text}` }] };
    },
  );
  return s;
});

const toRequest = (req: IncomingMessage): Request =>
  new Request(`${origin}${req.url}`, {
    method: req.method,
    headers: Object.entries(req.headers).flatMap(([k, v]) => (typeof v === "string" ? [[k, v] as [string, string]] : [])),
    ...(req.method !== "GET" && req.method !== "HEAD" && { body: Readable.toWeb(req) as ReadableStream, duplex: "half" }),
  } as RequestInit);

before(async () => {
  process.env.APPOS_CONFIG_DIR = mkdtempSync(join(tmpdir(), "appos-surface-"));
  process.env.APPOS_NO_SETUP = "1";
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://x").pathname;
    seen.push({ path, ...(req.headers.authorization && { auth: req.headers.authorization }) });
    let answer: Response;
    const file = /^\/api\/cloud\/cli\/app\/([^/]+)\/actor\/([^/]+)(\/.*)?$/.exec(path);
    if (req.headers.authorization !== `Bearer ${TOKEN}`) answer = Response.json({ error: "invalid_token" }, { status: 401 });
    else if (file && decodeURIComponent(file[1]!) === HARVEST && file[3] === "/agent") answer = Response.json({ surface: "mcp", mcp: "https://elsewhere.example/simon/Notes/mcp" });
    else if (file && decodeURIComponent(file[1]!) === HARVEST && file[3] === "/mcp") answer = await mcp.fetch(toRequest(req));
    else if (file && file[3] === "/agent") answer = Response.json({ error: "not-found" }, { status: 404 });
    else answer = Response.json({ error: "not-found" }, { status: 404 });
    res.writeHead(answer.status, Object.fromEntries(answer.headers));
    if (answer.body) for await (const chunk of answer.body as unknown as AsyncIterable<Uint8Array>) res.write(chunk);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
});
after(() => {
  server.close();
  rmSync(process.env.APPOS_CONFIG_DIR!, { recursive: true, force: true });
});

const fileUrl = (app: string, id: string) => `${origin}/api/cloud/cli/app/${encodeURIComponent(app)}/actor/${id}`;
const io = () => {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (t: string) => void out.push(t), err: (t: string) => void err.push(t) } };
};

test("a file's app and CLI URL from its CLI URL or the page appOS opened it at; a command name from its DID", async () => {
  assert.deepEqual(await lookupFile(`${origin}/a/${encodeURIComponent(HARVEST)}/cloud-Harvest-n1`), { url: fileUrl(HARVEST, "cloud-Harvest-n1"), app: HARVEST, id: "cloud-Harvest-n1" });
  assert.deepEqual(await lookupFile(fileUrl(HARVEST, "cloud-Harvest-n1")), { url: fileUrl(HARVEST, "cloud-Harvest-n1"), app: HARVEST, id: "cloud-Harvest-n1" });
  assert.equal(commandOf(HARVEST), "harvest");
  assert.equal(commandOf("did:key:z6Mk"), undefined);
  await assert.rejects(lookupFile(`${origin}/a/nope/x`), /No file at that address/);
});

test("GET <file>/agent with the CLI's sign-in: an MCP server is called at the file's CLI URL, whatever address it names", async () => {
  const url = fileUrl(HARVEST, "cloud-Harvest-n1");
  saveToken(url, { token: TOKEN, expiresAt: Date.now() + 3600_000 });
  assert.deepEqual(await surfaceOf(url), { surface: "mcp", mcp: `${url}/mcp` });
  const other = fileUrl("did:web:example.com:apps:plain", "x1");
  saveToken(other, { token: TOKEN, expiresAt: Date.now() + 3600_000 });
  assert.equal(await surfaceOf(other), undefined, "no agent surface: 404");
});

test("appos attach a file on MCP: kept as its app's name; appos harvest lists the tools, and calls one with typed arguments", async () => {
  const url = fileUrl(HARVEST, "cloud-Harvest-n2");
  saveToken(url, { token: TOKEN, expiresAt: Date.now() + 3600_000 });
  const attached = io();
  assert.equal(await appos(["attach", url], attached.io), 0, attached.err.join("\n"));
  assert.deepEqual(attached.out, ["Attached it as harvest. Its tools: appos harvest --help"]);
  assert.deepEqual({ ...files().harvest, attachedAt: 0 }, { url, app: HARVEST, command: "harvest", surface: "mcp", endpoint: `${url}/mcp`, follow: "always", attachedAt: 0 });

  const help = io();
  assert.equal(await appos(["harvest", "--help"], help.io), 0, help.err.join("\n"));
  assert.match(help.out[0]!, /^appos harvest <tool> --<argument> <value>\n\n {2}list\n {6}What was posted\n {2}post --text <string> \[--weight\] \[--urgent\] \[--tags\]\n {6}Post a note$/);

  const call = io();
  assert.equal(await appos(["harvest", "post", "--text", "42", "--weight", "2.5", "--urgent", "--tags", '["a","b"]'], call.io), 0, call.err.join("\n"));
  assert.deepEqual(call.out, ["posted 42"]);
  assert.deepEqual(posted.at(-1), { text: "42", weight: 2.5, urgent: true, tags: ["a", "b"] }, "the text stays text; the rest by their types");
  const listed = io();
  assert.equal(await appos(["harvest", "list", "--json"], listed.io), 0);
  assert.deepEqual(JSON.parse(listed.out[0]!).content[0].type, "text");
  // Every request went with the CLI's app token, to the file's own CLI URL.
  assert.ok(seen.filter((s) => s.path.startsWith(`/api/cloud/cli/app/${encodeURIComponent(HARVEST)}/actor/cloud-Harvest-n2`)).every((s) => s.auth === `Bearer ${TOKEN}`));

  // A tool or an argument it doesn't have: refused with what it has, nothing sent.
  const before = posted.length;
  const bad = io();
  assert.equal(await appos(["harvest", "post", "--txt", "x"], bad.io), 2);
  assert.match(bad.err.join("\n"), /post has no argument --txt\. It takes: --text, --weight, --urgent, --tags\./);
  const none = io();
  assert.equal(await appos(["harvest", "nope"], none.io), 2);
  assert.match(none.err.join("\n"), /harvest has no tool "nope"/);
  assert.equal(posted.length, before);

  // Its name is taken now: another file of the app needs --as; appos's own names never go to a file.
  const second = fileUrl(HARVEST, "cloud-Harvest-n3");
  saveToken(second, { token: TOKEN, expiresAt: Date.now() + 3600_000 });
  const taken = io();
  assert.equal(await appos(["attach", second], taken.io), 2);
  assert.match(taken.err.join("\n"), /harvest is attached already, to another file: attach this one with --as <name>/);
  const own = io();
  assert.equal(await appos(["attach", second, "--as", "inbox"], own.io), 2);
  assert.match(own.err.join("\n"), /inbox is one of appos's own commands/);
  const as = io();
  assert.equal(await appos(["attach", second, "--as", "notes", "--on-demand"], as.io), 0, as.err.join("\n"));
  assert.equal(files().notes?.follow, "on-demand");
  const listing = io();
  assert.equal(await appos(["files"], listing.io), 0);
  assert.equal(listing.out.length, 2);
  const detached = io();
  assert.equal(await appos(["detach", "notes"], detached.io), 0);
  assert.equal(files().notes, undefined);
});

test("arguments by their schema: --name value, --name=value, a flag alone for a boolean", () => {
  const tool = { name: "t", inputSchema: { properties: { n: { type: "integer" }, s: { type: "string" }, b: { type: "boolean" }, o: { type: "object" }, either: { type: ["string", "number"] } } } };
  assert.deepEqual(argumentsOf(["--n", "3", "--s=hello world", "--b", "--o", '{"x":1}', "--either", "7"], tool), { n: 3, s: "hello world", b: true, o: { x: 1 }, either: 7 });
  assert.throws(() => argumentsOf(["--n"], tool), /--n needs a value/);
  assert.throws(() => argumentsOf(["--n", "three"], tool), /--n is integer: "three" isn't/);
  assert.throws(() => argumentsOf(["loose"], tool), /takes its arguments as --<name> <value>/);
  assert.equal(toolsText("x", []), "x has no tools.");
});
