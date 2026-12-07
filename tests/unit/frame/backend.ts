// Frame's LiveWorker (apps/frame/backend) as appOS runs it, for the host and sync tests: the class wrapped by the
// platform's module (cloud/runtime.ts), over node:sqlite as a Durable Object's SQLite (durable-sql.ts), and a page's
// Statewire client per person, whose requests go straight to the LiveWorker's fetch().
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { StatewireClient, type StatewireClient as Client } from "statewire";
import { StatewireHttp } from "statewire/http";
import { afterAll, afterEach, vi } from "vitest";
import { backendModules } from "../../../cloud/runtime";
import type { Commands, State } from "../../../apps/frame/backend/src/host";
import { makeNode } from "../../../apps/frame/src/model/nodes";
import type { NodeType, Op, SceneNode } from "../../../apps/frame/src/model/types";
import { durableSql } from "../durable-sql";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

const repo = resolve(import.meta.dirname, "../../..");
const dir = mkdtempSync(join(tmpdir(), "frame-backend-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const source = `export { Frame } from ${JSON.stringify(join(repo, "apps/frame/backend/src/index.ts"))};`;
for (const [name, mod] of Object.entries(backendModules(source, ["Frame"]))) writeFileSync(join(dir, name), mod.js);
type Bare = typeof import("../../../apps/frame/backend/src/index").Frame;
const { Frame } = (await import(/* @vite-ignore */ pathToFileURL(join(dir, "appos.js")).href)) as { Frame: Bare };
export type FrameFile = InstanceType<Bare>;

const SHELL = "https://appos.example";

/** A Frame file's LiveWorker on `db`: a new one starts empty, another on the same db is the same file restarted. */
export function frameFile(db = new DatabaseSync(":memory:")): FrameFile {
  const file = new Frame({ storage: { sql: durableSql(db) } } as never, {} as never);
  const info = { app: "did:web:appos.example:apps:frame", owner: "simon", version: "1", instance: { className: "Frame", name: "f1", owner: "simon" }, origins: [SHELL] };
  (file as unknown as { __apposAttach(platform: object, info: object): boolean }).__apposAttach({}, info);
  return file;
}

/** Holds the page's commands (Statewire's POST /frames) until opened, to see what the page shows meanwhile. */
export function gate() {
  let open: () => void = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open };
}

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

/** `user`'s page on the file, as `role`. */
export function page(file: FrameFile, user: string, role: string, options: Pick<Client.Options<State | undefined, Commands>, "optimistic"> & { held?: Promise<void> } = {}) {
  const headers = { "x-appos-user": user, "x-appos-roles": role, origin: SHELL };
  const fetch = async (url: RequestInfo | URL, init?: RequestInit) => {
    if (options.held && String(url).endsWith("/frames")) await options.held;
    return file.fetch(new Request(url, init));
  };
  const client = new StatewireClient<State | undefined, Commands>({
    transport: StatewireHttp({ url: "https://actor.local/sw", headers, fetch }),
    ...(options.optimistic && { optimistic: options.optimistic }),
  });
  cleanups.push(() => client.dispose());
  return client;
}

/** A node of `type` with a fixed id, at the top level unless `props` says otherwise. */
export function shape(type: NodeType, id: string, props: Partial<SceneNode> = {}): SceneNode {
  return { ...makeNode(type, { parentId: null, index: "a0", name: id, x: 0, y: 0, width: 10, height: 10 }), ...props, id } as SceneNode;
}

export const create = (...nodes: SceneNode[]): Op[] => nodes.map((node) => ({ type: "create", node }));
