// Bakeoff's LiveWorker under test (apps/bakeoff), as appOS reaches it: built as the cloud builds a backend
// (cloud/runtime.ts), on an in-memory SQLite, with the page's Statewire client and agents' MCP clients through its
// fetch(). A test file using it mocks cloudflare:workers first, runs `cleanups` after each test and removes `dir` after
// all of them.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { expect } from "vitest";
import { backendModules } from "../../cloud/runtime";
import type { Commands, State } from "../../apps/bakeoff/backend/src/host";
import type { Detail } from "../../apps/bakeoff/backend/src/store";

export const repo = resolve(import.meta.dirname, "../..");
export const dir = mkdtempSync(join(tmpdir(), "bakeoff-"));
const source = `export { Bakeoff } from ${JSON.stringify(join(repo, "apps/bakeoff/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Bakeoff"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../apps/bakeoff/backend/src/index").Bakeoff;
const { Bakeoff } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Bakeoff: Bare };
export type File = InstanceType<Bare>;

export const SHELL = "https://appos.example";
/** A host's blob storage, in memory: each blob its parts. */
export function memoryBlobs() {
  const blobs = new Map<string, Uint8Array[]>();
  const info = (key: string) => {
    const parts = blobs.get(key);
    return parts && { key, size: parts.reduce((n, p) => n + p.length, 0), type: "application/octet-stream", parts: parts.length, at: 0 };
  };
  return {
    blobs,
    async blobPut(key: string, bytes: ArrayBuffer, options: { append?: boolean }) {
      blobs.set(key, [...(options.append ? (blobs.get(key) ?? []) : []), new Uint8Array(bytes)]);
      return info(key);
    },
    blobHead: async (key: string) => info(key) ?? null,
    blobPart: async (key: string, n: number) => blobs.get(key)?.[n]?.slice().buffer ?? null,
  };
}

export function bakeoff(db = new DatabaseSync(":memory:"), platform: object = {}): File {
  const sql = { exec: (query: string, ...bindings: unknown[]) => ({ toArray: () => db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[] }) };
  const file = new Bakeoff({ storage: { sql } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:bakeoff", owner: "simon", version: "1", instance: { className: "Bakeoff", name: "b1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach(platform, info);
  return file;
}

export const PAGE = { "x-appos-user": "simon", "x-appos-roles": "owner", origin: SHELL };
export const agentOf = (user: string, role: string) => ({ "x-appos-user": user, "x-appos-roles": role, "x-appos-via": "cli" });

export const cleanups: (() => unknown)[] = [];

export function page(file: File) {
  const client = new StatewireClient<State | undefined, Commands>({ transport: StatewireHttp({ url: "https://actor.local/sw", headers: PAGE, fetch: (url, init) => file.fetch(new Request(url, init)) }) });
  cleanups.push(() => client.dispose());
  return client;
}

export async function agent(file: File, headers: Record<string, string>) {
  const client = new Client({ name: "test", version: "1.0.0" }, { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL("https://actor.local/mcp"), { fetch: (url, init) => file.fetch(new Request(url, init)), requestInit: { headers } }));
  cleanups.push(() => client.close());
  return client;
}

export type Result = { content: { type: string; text: string }[]; isError?: boolean; structuredContent?: any };
export const call = async (client: Client, name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as Result;
export const ok = async (client: Client, name: string, args: Record<string, unknown> = {}) => {
  const r = await call(client, name, args);
  expect(r.isError, r.content[0]?.text).toBeFalsy();
  return r.structuredContent;
};

/** The run's Detail document, once the page has it and it holds. */
export async function detail(p: StatewireClient<State | undefined, Commands>, id: number, holds: (d: Detail) => boolean): Promise<Detail> {
  for (let i = 0; i < 200; i++) {
    const d = p.documents?.get("default", [String(id)]) as Detail | undefined;
    if (d && holds(d)) return d;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`run ${id}'s document never held: ${JSON.stringify(p.documents?.get("default", [String(id)]))}`);
}
