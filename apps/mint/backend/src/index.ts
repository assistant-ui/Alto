// Mint's LiveWorker (appos.actors.Mint): the page's door to the person's store. The store itself is the cloud's
// (cloud/mint.ts): it holds each app's signing key, so no app code, Mint's included, ever has one. The cloud offers
// its one host service, "mint", to this app alone, and acts for whoever's request it is (env.appos.host.call).
//
// The page calls mint(op, input) over RPC: store, create-store, apps, app, promote, rollback. Deploys come from the
// mint CLI (cli/mint.ts), which sends the build to the cloud itself: a build is bigger than a request to a LiveWorker.
import { DurableObject } from "cloudflare:workers";

type Host = { call(name: string, payload: unknown): Promise<unknown> };
const OPS = new Set(["store", "create-store", "apps", "app", "promote", "rollback"]);

export class Mint extends DurableObject {
  async mint(op: unknown, input: unknown): Promise<unknown> {
    if (typeof op !== "string" || !OPS.has(op)) throw new Error(`Mint has no ${JSON.stringify(op)}.`);
    const host = (this.env as { appos?: { host?: Host } }).appos?.host;
    if (!host) throw new Error("This host doesn't run Mint: open Mint in appOS Cloud.");
    return host.call("mint", { op, input: input ?? {} });
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
