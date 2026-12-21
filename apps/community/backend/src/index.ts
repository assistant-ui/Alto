// Community's LiveWorker (alto.actors.Community): one community, a Discord-style place of channels and messages, in one
// file. Its data lives in the LiveWorker's own SQLite, and one Statewire host per file (host.ts) serves both doors:
//
//   Through Alto, signed in (the page, never a CLI or an agent): /sw/stream and /sw/frames, the file's state over Statewire, and its commands
//   Through Alto, signed in (the page only, too): /files/<id>, the files on messages (files.ts)
//   Through Alto, for agents: the file's address + /mcp, the host's MCP server, which the manifest declares (alto.mcp)
//     and the platform hands to onMcp(). The Alto CLI reaches the same tools: `alto attach <link>`, then
//     `alto community <tool>`.
//   From Alto, as someone's access changes (shared, a role changed, removed, left): onAccess, which the host shows as
//     a join or leave line in the welcome channel.
//
// A new file is seeded on its first request: its channels and the owner's welcome (Store.seed). Who calls is the person
// the platform verified, with their role on the file (@alto-os/sdk/statewire's checks); nobody gets in without one, nor
// does someone an admin removed (host.ts kick): every door answers them 403 "removed".
import { DurableObject } from "cloudflare:workers";
import { Files, type Blobs } from "./files";
import { communityHost, Heard, Store, type AccessEvent, type Person } from "./host";

/** How long an access change waits for the host to act on it before the platform is told to try again. */
const ACCESS_WAIT_MS = 10_000;

/** The part of env.alto this file calls. */
type Platform = { members(): Promise<{ owner: string }>; people(): Promise<Person[]>; blobs?: Blobs; caller(): { user?: string; roles: string[]; via?: string } | undefined };

export class Community extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #files = new Files(this.#store, () => this.#alto.blobs);
  #access = new Heard<AccessEvent>();
  #host: ((request: Request) => Promise<Response>) | undefined;
  #seeding: Promise<void> | undefined;

  get #alto(): Platform {
    return (this.env as { alto: Platform }).alto;
  }

  /** The file, seeded once (its owner wrote the welcome), and its Statewire host, built on the first call (env.alto is ready then). */
  async #built(): Promise<(request: Request) => Promise<Response>> {
    if (!this.#store.seeded()) {
      this.#seeding ??= this.#alto.members().then(
        ({ owner }) => this.#store.seed(owner, Date.now()),
        (e: unknown) => {
          this.#seeding = undefined;
          throw e;
        },
      );
      await this.#seeding;
    }
    if (!this.#host) {
      this.#host = communityHost({ store: this.#store, files: this.#files, access: this.#access, people: () => this.#alto.people() }, this.env, this.ctx.storage.sql);
      void this.#files.sweep();
    }
    return this.#host;
  }

  /** The community's name, as Alto's file picker names the file. */
  title(): string | undefined {
    return this.#store.seeded() ? this.#store.community().name : undefined;
  }

  /** Someone's access changed: the host shows it. Not done in time, it throws, and the platform tells it again. */
  async onAccess(event: AccessEvent): Promise<void> {
    await this.#built();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([this.#access.tell(event), new Promise((_, fail) => (timer = setTimeout(() => fail(new Error("Community's host didn't take the access change in time.")), ACCESS_WAIT_MS)))]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** A request for the host or for a file, unless an admin removed who sent it. */
  async #serve(request: Request): Promise<Response> {
    const caller = this.#alto.caller();
    const user = caller?.user;
    const host = await this.#built();
    if (user && this.#store.isRemoved(user)) return Response.json({ error: "removed", message: "You were removed from this community." }, { status: 403 });
    const file = /^\/files\/([\w-]+)$/.exec(new URL(request.url).pathname);
    return file ? this.#files.fetch(request, file[1]!, caller) : host(request);
  }

  /** The file's MCP server: the platform's /mcp, with who calls. */
  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  /**
   * The page's door: /sw, the host's state and commands, and /files, the files on messages (any other path is 404). Only the page's: a CLI or an agent
   * (caller().via) holds its person's role here, and the owner's could remove people. Its door is onMcp, as a member.
   */
  async fetch(request: Request): Promise<Response> {
    if (this.#alto.caller()?.via) return Response.json({ error: "page-only", message: "Only Community's page comes in here. Use the file's MCP server (/mcp)." }, { status: 403 });
    return this.#serve(request);
  }
}
