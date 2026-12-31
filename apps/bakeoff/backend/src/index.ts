// Bakeoff's LiveWorker (alto.actors.Bakeoff): one file of runs, each a prompt a coding agent ran on in a fresh
// repository, with what it built. Its data lives in the LiveWorker's own SQLite (store.ts), and one Statewire host per
// file (host.ts) serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through Alto, signed in, for agents and runners: the file's address + /mcp, the host's MCP server, which the
//     manifest declares (alto.mcp) and the platform hands to onMcp(). A runner reaches it with the Alto CLI's
//     sign-in (runner/runner.ts).
//   Through Alto, signed in, anyone on the file: GET /runs/<id>/app.wbn, a convert or craft run's signed app (its
//     blob), which the page hands Alto to install (alto.install) when someone presses Play or Open; and
//     GET /runs/<id>/images/<name>, a picture a craft run's check took.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { Once } from "alto-ui/once-host";
import { bakeoffHost, type Blobs } from "./host";
import { imageKey, imageType } from "../../shared/craft";
import { Store, appKey } from "./store";
import type { Run } from "../../shared/runs";

type Env = { alto?: { instance: { name: string }; blobs?: Blobs & { get(key: string): Promise<{ size: number; body: ReadableStream } | null> }; caller(): { roles: string[] } | undefined } };

export class Bakeoff extends DurableObject<Env> {
  #runs = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #once = new Once((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #events = fileEvents(this.ctx.storage.sql);
  #host: ((request: Request) => Promise<Response>) | undefined;

  /**
   * A duplicate has this file's rows and none of its runners: a run going when it was made would show as running for good.
   * Once in a duplicate, those are failed, and answered.
   */
  #duplicated(): Run[] {
    const { kv } = this.ctx.storage;
    const [was, file] = [kv.get<string>("file"), this.env.alto?.instance.name];
    if (!file || was === file) return [];
    const left = was ? this.#runs.leave() : [];
    kv.put("file", file);
    return left;
  }

  #serve(request: Request): Promise<Response> {
    if (!this.#host)
      try {
        this.ctx.storage.transactionSync(() => this.#duplicated());
      } catch {
        // The storage is full. The file opens all the same, for runs to be removed; the first claim does this.
      }
    this.#host ??= bakeoffHost({ duplicated: () => this.#duplicated(), runs: this.#runs, once: this.#once, events: this.#events, blobs: () => this.env.alto?.blobs, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    const app = /^\/runs\/(\d+)\/app\.wbn$/.exec(new URL(request.url).pathname);
    if (app && request.method === "GET") return this.#app(Number(app[1]));
    const image = /^\/runs\/(\d+)\/images\/([\w.-]+)$/.exec(new URL(request.url).pathname);
    if (image && request.method === "GET") return this.#image(Number(image[1]), image[2]!);
    return this.#serve(request);
  }

  /** A picture a craft run's check took, for anyone with a role on the file. */
  async #image(id: number, name: string): Promise<Response> {
    if (!this.env.alto?.caller()?.roles.length) return Response.json({ error: "forbidden", message: "Only people on this file can see its runs." }, { status: 403 });
    const blob = this.#runs.hasImage(id, name) && (await this.env.alto.blobs?.get(imageKey(id, name)));
    if (!blob) return Response.json({ error: "not-found", message: `Run ${id} has no image ${name}.` }, { status: 404 });
    return new Response(blob.body, { headers: { "content-type": imageType(name), "content-length": String(blob.size), "cache-control": "private, max-age=31536000, immutable" } });
  }

  /** A convert run's signed app, for anyone with a role on the file. */
  async #app(id: number): Promise<Response> {
    if (!this.env.alto?.caller()?.roles.length) return Response.json({ error: "forbidden", message: "Only people on this file can play its runs." }, { status: 403 });
    // Not a copy still arriving: its bundle may be only part there.
    const run = this.#runs.get(id);
    const blob = run?.app && !run.copying && (await this.env.alto.blobs?.get(appKey(id)));
    if (!blob) return Response.json({ error: "not-found", message: `Run ${id} has no app.` }, { status: 404 });
    return new Response(blob.body, { headers: { "content-type": "application/octet-stream", "content-length": String(blob.size), "cache-control": "no-store" } });
  }
}
