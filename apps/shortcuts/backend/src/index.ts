import { DurableObject } from "cloudflare:workers";
import { fileEvents, statewireFile } from "@alto-os/sdk/statewire";
import { examples, type Library } from "../../shared/model";
import { ShortcutsHost } from "./host";

export class Shortcuts extends DurableObject {
  #host?: (request: Request) => Promise<Response>;

  #serve(request: Request) {
    if (!this.#host) {
      const { kv, sql } = this.ctx.storage;
      const file = {
        read: () => kv.get<Library>("library") ?? { rev: 0, shortcuts: examples },
        write: (library: Library) => kv.put("library", library),
        events: fileEvents(sql),
        atomic: (work: () => void) => this.ctx.storage.transactionSync(work),
      };
      this.#host = statewireFile(() => ShortcutsHost(file), this.env, sql);
    }
    return this.#host(request);
  }

  onMcp(request: Request) {
    return this.#serve(request);
  }

  fetch(request: Request) {
    return this.#serve(request);
  }
}
