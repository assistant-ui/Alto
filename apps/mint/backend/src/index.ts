// Mint's LiveWorker (alto.actors.Mint): the page's door to the person's store. The store itself is the cloud's
// (MintStore): it holds each app's signing key, so no app code, Mint's included, ever has one. The cloud offers
// its one host service, "mint", to this app alone, and acts for whoever's request it is (env.alto.host.call).
//
// The page calls mint(op, input) over RPC: store, create-store, apps, app, promote, rollback, unlist, relist; the cloud refuses any other. Deploys come from the
// mint CLI (cli/mint.ts), which sends the build to the cloud itself: a build is bigger than a request to a LiveWorker.
// No check of how the caller came (env.alto.caller().via), on purpose: the mint CLI does these same things for its
// person (mint promote, rollback, unlist, relist), so their command line is a way in that Mint offers; and this file
// keeps no key to read.
import { DurableObject } from "cloudflare:workers";

type Host = { call(name: string, payload: unknown): Promise<unknown> };

export class Mint extends DurableObject {
  async mint(op: unknown, input: unknown): Promise<unknown> {
    const host = (this.env as { alto?: { host?: Host } }).alto?.host;
    if (!host) throw new Error("This host doesn't run Mint: open Mint in Alto Cloud.");
    return host.call("mint", { op, input: input ?? {} });
  }

  fetch(): Response {
    return new Response("Not found", { status: 404 });
  }
}
