// Registry's LiveWorker (alto.actors.Registry): one file is a team's registry, the components they added.
//
//   /sw, /mcp            the page and agents, through Alto, signed in
//   link(name)           the page's call: an address that installs one component, for an hour. The file is private, and
//                        shadcn's command can't sign in, so Alto signs that one path (env.alto.signUrl). It does while
//                        the file's owner has it open to the web, which the page asks them for.
//   /r/<name>.json       that address: the component as shadcn's command reads it. Only a signed request gets it.
import { DurableObject } from "cloudflare:workers";
import { registryHost, Store } from "./host";
import { itemOf } from "../../shared/item";

type AltoHost = {
  caller(): { roles: string[]; signed?: true } | undefined;
  signUrl(path: string, options: { ttlSeconds: number }): Promise<string | undefined>;
};
const HOUR = 3600;

export class Registry extends DurableObject {
  #store = new Store((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray());
  #host: ((request: Request) => Promise<Response>) | undefined;

  get #alto() {
    return (this.env as { alto: AltoHost }).alto;
  }

  #serve(request: Request): Promise<Response> {
    this.#host ??= registryHost({ store: this.#store, atomic: (work) => this.ctx.storage.transactionSync(work) }, this.env, this.ctx.storage.sql);
    return this.#host(request);
  }

  onMcp(request: Request): Promise<Response> {
    return this.#serve(request);
  }

  async fetch(request: Request): Promise<Response> {
    if (!this.#alto.caller()?.signed) return this.#serve(request);
    const name = /^\/r\/([a-z0-9-]+)\.json$/.exec(new URL(request.url).pathname)?.[1];
    const component = name && this.#store.named(name);
    return component ? Response.json(itemOf(component)) : Response.json({ error: "not-found", message: "No such component." }, { status: 404 });
  }

  /** `closed`: the file's owner hasn't let it make such addresses. */
  async link(name: unknown): Promise<{ url: string } | { closed: true }> {
    if (!this.#alto.caller()?.roles.length) throw new Error("Only people on this registry install from it.");
    const component = this.#store.named(String(name));
    if (!component) throw new Error("Somebody removed this component.");
    let url: string | undefined;
    try {
      url = await this.#alto.signUrl(`/r/${component.name}.json`, { ttlSeconds: HOUR });
    } catch (e) {
      if (e instanceof Error && e.message.includes("not-allowed")) return { closed: true };
      throw e;
    }
    if (!url) throw new Error("Save this registry to your files first. Then it has an address to install from.");
    return { url };
  }
}
