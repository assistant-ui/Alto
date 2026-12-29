// `cloudflare:workers` for a backend run off workerd: a host's box (box-entry.ts, which loads this file as it is) and
// the app stub (scripts/app-stub.mjs). It has the one name a LiveWorker's module imports from it, the class it extends,
// so a module that imports any other fails to load, naming it, rather than getting something that only looks like it.
export class DurableObject<Env = unknown> {
  ctx: unknown;
  env: Env;
  constructor(ctx: unknown, env: Env) {
    this.ctx = ctx;
    this.env = env;
  }
}
