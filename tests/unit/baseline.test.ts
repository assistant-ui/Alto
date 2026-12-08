// The baseline app (apps/baseline), every app's start: one Statewire host per file serves the page's live state at /sw
// and the MCP server at /mcp. Through the LiveWorker's fetch() as appOS reaches it (the platform module,
// cloud/runtime.ts, hands /mcp to onMcp with who calls): the page adds a note and an agent sees it, an agent adds one
// and the page has it at once and hears `added`; a viewer reads but can't write; nobody gets in without the platform's
// user, and no page from another origin than the shell's. `pnpm app:new` makes a new app from it.
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { backendModules } from "../../cloud/runtime";
import type { Commands, State } from "../../apps/baseline/backend/src/host";
// @ts-expect-error: a script, with no types.
import { newApp } from "../../scripts/app-new.mjs";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));
const repo = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "baseline-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Baseline } from ${JSON.stringify(join(repo, "apps/baseline/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Baseline"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/baseline/backend/src/index").Baseline;
const { Baseline } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Baseline: Bare };
type File = InstanceType<Bare>;

const SHELL = "https://appos.example";
function baseline(db = new DatabaseSync(":memory:")): File {
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Baseline({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:baseline", owner: "simon", version: "1", instance: { className: "Baseline", name: "b1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach({}, info);
  return file;
}

const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner", origin: SHELL };
const agentOf = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "mcp" });

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function page(file: File, headers: Record<string, string> = PAGE) {
  const client = new StatewireClient<State | undefined, Commands>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers, fetch: (url, init) => file.fetch(new Request(url, init)) }) });
  cleanups.push(() => client.dispose());
  return client;
}

async function agent(file: File, headers: Record<string, string>) {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers } }));
  cleanups.push(() => client.close());
  return client;
}

type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };
const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, r.content[0]?.text).toBeFalsy();
  return r.structuredContent;
};

describe("the baseline app", () => {
  it("is one host for the page and agents: a note from either shows on the other, and agents hear added", async () => {
    const file = baseline();
    const p = page(file);
    expect((await p.until((s) => Array.isArray(s.notes))).notes).toEqual([]);
    await p.commands.add("From the page");
    const a = await agent(file, agentOf("simon", "owner"));
    expect((await ok(a, "list")).notes.map((n: { text: string }) => n.text)).toEqual(["From the page"]);

    // Waiting: another agent's note wakes it, and the page has it.
    const waiting = ok(a, "wait_for_events", { names: ["added"] });
    await new Promise((r) => setTimeout(r, 20));
    const other = await agent(file, agentOf("ada", "editor"));
    const { id } = await ok(other, "add", { text: "From an agent" });
    expect((await waiting).events.map((e: { name: string; data: { id: number; text: string } }) => [e.name, e.data.id, e.data.text])).toEqual([["added", id, "From an agent"]]);
    expect((await p.until((s) => s.notes.length === 2)).notes.map((n) => n.text)).toEqual(["From the page", "From an agent"]);

    await ok(other, "remove", { id });
    expect((await p.until((s) => s.notes.length === 1)).notes[0]!.text).toBe("From the page");
  });

  it("keeps its notes in the file: a restart reads them back", async () => {
    const db = new DatabaseSync(":memory:");
    const p = page(baseline(db));
    await p.until((s) => Array.isArray(s.notes));
    await p.commands.add("Kept");
    expect((await page(baseline(db)).until((s) => s.notes?.length === 1)).notes[0]!.text).toBe("Kept");
  });

  it("lets a viewer read but not write, and refuses empty and long notes", async () => {
    const file = baseline();
    const viewer = await agent(file, agentOf("ada", "viewer"));
    expect((await ok(viewer, "list")).notes).toEqual([]);
    const refused = await call(viewer, "add", { text: "Hi" });
    expect([refused.isError, refused.content[0]!.text]).toEqual([true, expect.stringContaining("owner and editors")]);
    const owner = await agent(file, agentOf("simon", "owner"));
    expect((await call(owner, "add", { text: "  " })).isError).toBe(true);
    expect((await call(owner, "add", { text: "x".repeat(2001) })).isError).toBe(true);
    expect((await call(owner, "remove", { id: 99 })).isError).toBe(true);
  });

  it("lets nobody in without the platform's user, and no page from another origin", async () => {
    const file = baseline();
    expect((await file.fetch(new Request("https://actor.local/sw/stream?client=c1"))).status).toBe(403);
    expect((await file.fetch(new Request("https://actor.local/sw/stream?client=c1", { headers: { ...PAGE, origin: "https://evil.example" } }))).status).toBe(403);
    expect((await file.fetch(new Request("https://actor.local/notes", { headers: PAGE }))).status).toBe(404);
  });
});

describe("app:new", () => {
  /** A repo with what app:new reads: the baseline, other apps' configs and package.json. */
  function scratchRepo() {
    const root = mkdtempSync(join(tmpdir(), "app-new-"));
    cleanups.push(() => rmSync(root, { recursive: true, force: true }));
    cpSync(join(repo, "apps/baseline"), join(root, "apps/baseline"), { recursive: true, filter: (src) => !/\/(node_modules|dist)$/.test(src) });
    for (const app of ["harvest", "blueprints"]) cpSync(join(repo, `apps/${app}/vite.config.ts`), join(root, `apps/${app}/vite.config.ts`));
    writeFileSync(join(root, "package.json"), `${JSON.stringify({ name: "appos", scripts: { "baseline:dev": "x", "later:dev": "z" } }, null, 2)}\n`);
    return root;
  }

  it("copies the baseline under the new name, with its own key, identity, feed, port and scripts", () => {
    const root = scratchRepo();
    const key = join(root, "keys/appos-notes.pem");
    newApp({ repo: root, name: "notes", key });
    const app = join(root, "apps/notes");
    const manifest = JSON.parse(readFileSync(join(app, "manifest.json"), "utf8"));
    expect([manifest.name, manifest.appos.did, manifest.appos.extension, manifest.appos.update, Object.keys(manifest.appos.actors), manifest.appos.mcp]).toEqual([
      "Notes",
      "did:web:appos.assistant-ui.workers.dev:apps:notes",
      "notes",
      "https://appos.assistant-ui.workers.dev/apps/notes/updates.json",
      ["Notes"],
      true,
    ]);
    const files = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]));
    const texts = files(app).map((f) => readFileSync(f, "utf8"));
    expect(texts.filter((t) => /(?<!-)\b[Bb]aseline\b/.test(t))).toEqual([]);
    // The baseline's spaces pilot stays behind: its module, its lexicons, its manifest entry and its marked lines.
    expect(files(app).filter((f) => /space\.ts$|lexicons/.test(f))).toEqual([]);
    expect(texts.filter((t) => /pilot:spaces|NoteSpace|atproto/.test(t))).toEqual([]);
    // A CSS class is not the app's name.
    expect(readFileSync(join(app, "src/main.tsx"), "utf8")).toContain("items-baseline");
    expect(readFileSync(join(app, "backend/src/index.ts"), "utf8")).toContain("export class Notes extends DurableObject");
    expect(readFileSync(join(app, "vite.config.ts"), "utf8")).toContain(`staticApp(import.meta.dirname, "notes", 10063,`);

    const did = JSON.parse(readFileSync(join(root, "public/apps/notes/did.json"), "utf8"));
    expect([did.id, did.verificationMethod[0].publicKeyMultibase.startsWith("z6Mk"), did.service[0].serviceEndpoint]).toEqual([manifest.appos.did, true, manifest.appos.update]);
    expect(statSync(key).mode & 0o777).toBe(0o600);
    expect(Object.keys(JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts)).toEqual(["baseline:dev", "notes:dev", "notes:publish", "later:dev"]);

    // Once only: the name, its key and its scripts are taken now.
    expect(() => newApp({ repo: root, name: "notes", key: join(root, "keys/other.pem") })).toThrow(/exists already/);
    expect(() => newApp({ repo: root, name: "Notes!", key })).toThrow(/lowercase/);
  });
});
