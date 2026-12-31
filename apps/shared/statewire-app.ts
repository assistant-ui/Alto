import type { Sql, statewireFile } from "@alto-os/sdk/statewire";
import { DurableObject } from "cloudflare:workers";

type Query = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
/** Runs `work` as one write: when it throws (a write refused for want of room), nothing of it is kept. */
export type Atomic = (work: () => void) => void;
type Serve = ReturnType<typeof statewireFile>;

// Keep the file and its event store from creation. The host needs env.alto, available only on the first request.
export function statewireApp<File>(open: (query: Query, sql: Sql, atomic: Atomic) => File, host: (file: File, env: unknown, sql: Sql) => Serve) {
  return class extends DurableObject {
    /** For a method of the app's own class. A page or an agent can't reach a field. */
    protected readonly file = open((query, ...bindings) => this.ctx.storage.sql.exec(query, ...bindings).toArray(), this.ctx.storage.sql, (work) => this.ctx.storage.transactionSync(work));
    #host?: Serve;

    fetch(request: Request): Promise<Response> {
      this.#host ??= host(this.file, this.env, this.ctx.storage.sql);
      return this.#host(request);
    }

    onMcp(request: Request): Promise<Response> {
      return this.fetch(request);
    }
  };
}
