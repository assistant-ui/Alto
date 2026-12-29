// Experimental and private: the chat app a person chose (the "assistant" role, roles.ts) reads the agents on that person's
// own computers. Switched off for everyone ALTO_ASSISTANT_HOSTS doesn't name.
//
//   GET /agents/assistant?app=<DID>                   { hosts: [{ id, name, online, old? }] }, old: it can't be read yet
//   GET /agents/hosts/<id>/assistant?app=<DID>&client=<Statewire client id>&line=<its id>   a WebSocket to that computer
//                                                     (agentbase.ts AgentbaseHost, "assistant")
//
// The shell alone asks, for a frame it knows runs `app`. The cloud checks again, on what it has itself: the app holds the
// person's role now, and the computer is theirs. Another app picked, or a sign-out, ends every connection, on every device (endLines).
//
// Statewire frames go through, for reading alone: one with a command in it ends the connection (readOnly). Nothing is
// signed by the person's browser but the connection itself, so a computer mustn't act on what comes this way either.
// Nothing of it is kept here.
import type { CloudExports } from "../../platform/rpc";
import { json, fail } from "../../answers";
import { log } from "../../platform/log";
import { storageDid } from "../../identity/did/did-alias";
import { rolesOf } from "../../roles";
import { OWN_ASSISTANT } from "../../../../packages/app-bundle/src/app-roles";
import { HOST_ID, LINE_APP, LINE_CLIENT, LINE_ID, LINE_URL, WATCH_OWNER, errorKind, hostViews, linesOn, twice } from "./agentbase";
import { randomId } from "../../b64";
import type { HostAgent } from "../../../../packages/sdk/src/experimental-hosts";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";

/** Why `app` may not read this person's agents now; undefined: it may. */
async function refused(exports: CloudExports, user: string, app: string): Promise<Response | undefined> {
  const holder = (await rolesOf(exports, user)).holders.assistant ?? OWN_ASSISTANT;
  const [asks, holds, own] = await Promise.all([app, holder, OWN_ASSISTANT].map((did) => storageDid(exports, did)));
  if (asks !== holds) return fail("not-assistant", "Only the app you chose as your assistant can read your agents.", 403);
  // While it is experimental: Alto doesn't ask the person about another app yet.
  if (asks !== own) return fail("not-open-yet", "For now, only Alto's own Chat can read your agents.", 403);
  return undefined;
}

/** Statewire's own rule for a client's id. */
const CLIENT_ID = /^[A-Za-z0-9._~-]{1,256}$/;

/** The two calls above; undefined for any other path. */
export async function lineRoute(request: Request, path: string, user: string, deps: { exports: CloudExports; env: { ALTO_ASSISTANT_HOSTS?: string }; signedOut: () => Promise<boolean> }): Promise<Response | undefined> {
  const { exports, env, signedOut } = deps;
  const host = /^\/agents\/hosts\/([^/]+)\/assistant$/.exec(path)?.[1];
  if ((host === undefined && path !== "/agents/assistant") || request.method !== "GET") return undefined;
  if (!linesOn(env, user)) return fail("unavailable", "This isn't switched on.", 404);
  const q = new URL(request.url).searchParams;
  const app = q.get("app") ?? "";
  if (!parseDid(app)) return fail("bad-did", "Name the app by its DID.", 400);
  // Its browser still sends the cookie of a sign-in that just ended, until the sign-out's answer is there.
  const may = async () => ((await signedOut()) ? fail("signed-out", "Sign in with assistant-ui.", 401) : refused(exports, user, app));
  const no = await may();
  if (no) return no;
  if (host === undefined) {
    const hosts = (await hostViews(exports, user)).map(async ({ id, name, online, hello }) => {
      const agents: HostAgent[] | undefined = hello?.assistant && (await exports.AgentbaseHost.getByName(id).offers(user));
      const hidden: string[] = await exports.AgentbaseHost.getByName(id).hidden(user);
      return { id, name, online, ...(hello?.assistant ? {} : { old: true }), ...(agents && { agents }), ...(hello?.resumes && { resumes: true }), ...(hidden.length && { hidden }) };
    });
    return json({ hosts: await Promise.all(hosts) });
  }
  if (!HOST_ID.test(host)) return fail("no-host", "No such host.", 404);
  const client = q.get("client") ?? "";
  if (!CLIENT_ID.test(client)) return fail("bad-request", "Send client: the Statewire client's id.", 400);
  const stub = exports.AgentbaseHost.getByName(host);
  // The shell names it, as its browser signs for it (agentbase.ts "assistant").
  const id = q.get("line") ?? randomId(16);
  if (!/^[A-Za-z0-9_-]{22}$/.test(id)) return fail("bad-request", "line is the connection's id.", 400);
  const res: Response = await stub.fetch(new Request(LINE_URL, { headers: { upgrade: request.headers.get("upgrade") ?? "", [WATCH_OWNER]: user, [LINE_APP]: app, [LINE_CLIENT]: client, [LINE_ID]: id } }));
  if (res.status !== 101) return res;
  // Another app may have been picked meanwhile, or they signed out, the endLines done before this one was there to end.
  const since = await may().catch(() => fail("try-again", "Try again.", 503));
  if (since) await stub.endLines(user, "ended", id);
  return since ?? res;
}

/**
 * Every connection of the person's ends now, whichever device or window it is from: for good as another app is picked
 * ("ended"), or to be asked for anew by whoever is still signed in, as they signed out somewhere ("again"). One that
 * couldn't be told ends by its age (agentbase.ts LINE_LIFE_MS).
 */
export async function endLines(exports: CloudExports, env: { ALTO_ASSISTANT_HOSTS?: string }, user: string, why: "ended" | "again"): Promise<void> {
  if (!linesOn(env, user)) return;
  const failed = (e: unknown) => log("assistant-line-end-failed", { error: errorKind(e) });
  const ids = await twice<string[]>(() => exports.Workspace.getByName(user).agentbaseHosts()).catch((e: unknown) => (failed(e), []));
  await Promise.all(ids.map((id) => twice(() => exports.AgentbaseHost.getByName(id).endLines(user, why)).catch(failed)));
}
