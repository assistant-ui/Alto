import { DurableObject } from "cloudflare:workers";
import { designHost } from "./host";

export class Design extends DurableObject {
  #host?: (request: Request) => Promise<Response>;

  fetch(request: Request): Promise<Response> {
    this.#host ??= designHost(this.env, this.ctx.storage.sql, (work) => this.ctx.storage.transactionSync(work));
    return this.#host(request);
  }

  onMcp(request: Request): Promise<Response> {
    return this.fetch(request);
  }
}
