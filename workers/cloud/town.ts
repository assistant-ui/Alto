// What alto.town may know: the entrypoint its Worker (workers/town) reads, and the cloud's own reads of the same files.
// Only what a person published, never whether a handle exists: first handles come from people's emails, so a name
// answers here only once its person published under it (handles.ts confirm), and until then as one nobody has.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { Holder } from "./identity/accounts/handles";
import type { ShownApp } from "./apps/publishing/mint";
import { SLUG } from "./apps/publishing/mint-did";
import { isTownName, parseTownPath, TOWN } from "./town-did";
import type { Env } from "./platform/config";

/** A person's page: their name and the apps they offer, or, with `app`, that one alone. `moved`: under their name now. */
export type TownPage = { name: string; apps: ShownApp[] } | { moved: string };

/** The store of the person `user` (mint.ts). */
export const personStore = (exports: any, user: string): any => exports.MintStore.getByName(`p:${user}`);

/**
 * An app's DID document or feed on alto.town, null for none: the public's, or, with `own`, the cloud's own read, which
 * has the document before the app's first build is offered (that build is checked against it).
 */
export async function townFile(exports: any, name: string, app: string, file: "did.json" | "updates.json", own = false): Promise<unknown | null> {
  if (!isTownName(name) || !SLUG.test(app)) return null;
  const holder: Holder | null = await exports.Directory.getByName("all").holder(name);
  if (!holder || !(own || holder.confirmed)) return null;
  return personStore(exports, holder.user).townFile(name, app, file, own);
}

/** townFile for a URL the cloud would fetch, as its own; undefined for a URL that isn't one. */
export async function ownTownFile(exports: any, url: string): Promise<Response | undefined> {
  const u = new URL(url);
  const at = u.protocol === "https:" && u.host.endsWith(`.${TOWN}`) ? parseTownPath(u.pathname) : undefined;
  if (!at?.app || !at.file) return undefined;
  const doc = await townFile(exports, u.host.slice(0, -TOWN.length - 1), at.app, at.file, true);
  return doc ? new Response(JSON.stringify(doc), { headers: { "content-type": "application/json" } }) : new Response("Not found", { status: 404 });
}

export class TownEntry extends WorkerEntrypoint<Env> {
  async page(name: string, app?: string): Promise<TownPage | null> {
    if (!isTownName(name) || (app !== undefined && !SLUG.test(app))) return null;
    const holder: Holder | null = await this.ctx.exports.Directory.getByName("all").holder(name);
    if (!holder?.confirmed) return null;
    const apps: ShownApp[] = await personStore(this.ctx.exports, holder.user).shown(app ?? null);
    if (!apps.length) return null;
    return holder.current === name ? { name, apps } : { moved: holder.current };
  }

  file(name: string, app: string, file: "did.json" | "updates.json"): Promise<unknown | null> {
    return townFile(this.ctx.exports, name, app, file);
  }
}
