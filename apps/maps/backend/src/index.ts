// Maps's LiveWorker (alto.actors.Maps): one map file. Through Alto, signed in, the page reaches /sw/stream and
// /sw/frames, the file's state over Statewire (host.ts). Who calls is the person the platform verified, with their role
// on the file (@alto-os/sdk/statewire's checks); nobody gets in without one.
import { DurableObject } from "cloudflare:workers";
import { mapsHost } from "./host";

export class Maps extends DurableObject {
  #host: ((request: Request) => Promise<Response>) | undefined;

  /** The page's door: /sw, the host's state (any other path is 404). Built on its first request, when env.alto is ready. */
  fetch(request: Request): Promise<Response> {
    this.#host ??= mapsHost(this.env, this.ctx.storage.sql);
    return this.#host(request);
  }
}
