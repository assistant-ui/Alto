// Artifacts' LiveWorker (alto.actors.Artifacts): a file is one artifact, something made for a person. Its data lives in
// the LiveWorker's own SQLite, and one Statewire host per file (host.ts) serves both doors:
//
//   Through Alto, signed in (the page): /sw/stream and /sw/frames, the artifact over Statewire, and its commands; and,
//     by the page's liveWorker.call, `page` (its HTML), `about` (what the app's start page lists it by), `fill`
//     (what the start page puts in a file it just made) and `rename` (the title, as the start page renamed the file). Alto asks `title` for the file's name.
//   Through Alto, signed in, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares
//     (alto.mcp) and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`,
//     then `alto artifacts <tool>`.
//
// Who calls is the person the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets
// in without one.
import { DurableObject } from "cloudflare:workers";
import { fileEvents } from "@alto-os/sdk/statewire";
import { Once } from "alto-ui/once-host";
import { artifactsHost, htmlOf, kindOf, Store, titleOf, type Artifact, type File, type Page } from "./host";

type AltoHost = { caller(): { roles: string[] } | undefined };

export class Artifacts extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  /** The file's MCP events, kept in its SQLite: made with the file, so none is lost before the host is built. */
  #events = fileEvents(this.ctx.storage.sql);
  #once = new Once((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #file: File = { store: this.#store, once: this.#once, events: this.#events, atomic: (work) => this.ctx.storage.transactionSync(work) };
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The file's Statewire host, built on its first request (env.alto is ready then). */
  #serve(request: Request): Promise<Response> {
    this.#host ??= artifactsHost(this.#file, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  /** The artifact's HTML and its version, for anyone on the file: the state lists it without. null: the file holds none. */
  page(): Page | null {
    return this.#store.page() ?? null;
  }

  /** What the start page lists the file by, for anyone on it. null: the file holds none. */
  about(): Artifact | null {
    return this.#store.artifact() ?? null;
  }

  /**
   * What a file the start page just made holds: its owner's or an editor's to give, once, before any page is on it
   * (an open file is made through its host, which every page on it hears). One that holds an artifact keeps it.
   */
  fill(title: unknown, kind: unknown, html: unknown): Artifact {
    this.#writer();
    const held = this.#store.artifact();
    if (held) return held;
    if (this.#host) throw new Error("This artifact is open: make it there.");
    const artifact: Artifact = { title: titleOf(title), kind: kindOf(kind), at: Date.now(), version: crypto.randomUUID() };
    htmlOf(html);
    this.#store.make(artifact, html);
    return artifact;
  }

  /** Titles the artifact as its file was just named, for its owner or an editor. A file that holds none has no title to change. */
  async rename(title: unknown): Promise<void> {
    this.#writer();
    const to = titleOf(title);
    const artifact = this.#store.artifact();
    if (!artifact || artifact.title === to) return;
    if (this.#file.retitle) return void (await this.#file.retitle(to));
    this.#store.rename(to);
    // Kept for whoever asks once the host runs.
    this.#events.emit("changed", { title: to, kind: artifact.kind, change: "renamed" });
  }

  #writer() {
    const roles = (this.env as { alto?: AltoHost }).alto?.caller()?.roles ?? [];
    if (!roles.includes("owner") && !roles.includes("editor")) throw new Error("Only the file's owner and editors change the artifact.");
  }

  /** The file's name where Alto lists files, until the person gives it another. */
  title(): string | undefined {
    return this.#store.artifact()?.title;
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /** The page's door: /sw, the host's state and commands (any other path is 404). */
  fetch(request: Request): Promise<Response> {
    return this.#serve(request);
  }
}
