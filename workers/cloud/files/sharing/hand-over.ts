// Handing a file over: its owner asks somebody who is on it already, and once they accept it is theirs, with the storage
// it takes and the say over who is on it. The owner before stays on it as an editor. The file keeps its id, its data, its
// people and its share links.
//
//   ask      the file keeps it (AppRunner "hand-over"), and the person's Inbox, for their Home. One at a time, HAND_OVER.askMs at most
//   accept   their storage takes the file first, then whose it is changes in one write in the file, which alone decides who may
//            do what. Everything that says so elsewhere (the app's store, both file trees, both storages, connections,
//            notices) hears it after, as often as it takes (AppRunner "handed", #index "owner")
//
// Both are Alto's own: ShellEntry's route for the person signed in, never a call on the file, which an app's page could
// make its shell send, nor a CLI's or an agent's.
//
// What would pass on more than the file can't be handed over (AppRunner #cantHandOver): one that may be signed in to a service
// as its owner (env.alto.oauth), and one whose app fills an OS role for its owner (roles.ts), like the AI gateway's, whose
// keys lie in it readable. What the owner added for it goes: their connections, and what the app sealed no longer opens
// (seal-key.ts). Agents come off: each knows the file by its address, which starts with its owner's handle; that address
// stays the file's (drive/tree.ts MOVED). It is closed to the web unless the new owner says it stays open. What an app itself
// kept of its owner's in the file goes with it: Alto can't see that, and says so before.
import { appRunner, didBatch, storageDid } from "../../identity/did/did-alias";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { parseLiveWorkerId } from "../../../dashboard/src/lib/live-workers/model";
import { fileName } from "../../../dashboard/src/lib/shown-name";
import { fail, json } from "../../answers";
import { jsonBody } from "../../runtime/requests";
import type { Env } from "../../platform/config";
import type { Notice } from "./inbox";

export const HAND_OVER = {
  askMs: 30 * 86400_000,
  /** What one person asks an hour: somebody closing their account has many files. */
  asksPerHour: 60,
  /** The asks one Inbox holds, and of them one person's. */
  waiting: 500,
  waitingFromOne: 200,
  /** After a no, the same person isn't asked for the same file again for this long, unless they say they would take it after all. */
  declinedMs: 7 * 86400_000,
  /** How long accepting waits for what the owner is doing in the file at that moment. */
  settleMs: 10_000,
} as const;

/** What the file keeps of its open ask. */
export interface HandOver {
  id: string;
  from: string;
  to: string;
  at: number;
  expiresAt: number;
}
/** What is still to be told of one that happened: gone once all of it is. The file keeps a list: it may change hands again before. */
export interface Handed {
  id: string;
  from: string;
  to: string;
  at: number;
  /** The file's name with the owner before, and whether a person gave it. */
  name?: string;
  named?: boolean;
  /** The owner's connections it had, who had an invite nobody answered, and whose agents were on it. */
  connections: string[];
  invited: string[];
  agents: string[];
}
/** The ask in the Inbox of who is asked. */
export interface HandOverAsk extends HandOver {
  app: string;
  /** The file's id; `id` is the ask's. */
  file: string;
  /** The owner's handle: their account, never a name they chose. */
  byHandle?: string;
  title?: string;
}
export type No = { error: string; message: string; status: number };
/** What who declined it lately hears of the file, and no more: they may say that they would take it after all. */
export interface Declined {
  declined: true;
}
/** What Alto shows before either of them presses. */
export interface HandOverLook {
  ask?: Pick<HandOver, "id" | "to" | "at" | "expiresAt">;
  /** Why it can't be handed over, whoever asks. */
  cant?: string;
  /** Its address, without Alto's origin: any device of theirs opens it by that. */
  path?: string;
  bytes: number;
  people: number;
  openWeb: boolean;
  invites: number;
  connections: number;
  agents: number;
}

export const no = (error: string, message: string, status = 409): No => ({ error, message, status });
export const HOLDS_KEYS = "This file can't be handed over: it may hold its owner's sign-in or keys.";
/** For who is asked, whose Home then drops the ask; the owner's late "back" gets NOT_ASKED. */
export const NO_ASK = no("no-ask", "Nobody is asking you to take this file over any more.", 404);
export const NOT_ASKED = no("not-asked", "They aren't being asked any more.", 404);
export const STILL = no("busy", "Something is still being done in this file. Try again in a moment.", 503);
const OFF = "Files can't be handed over yet.";

const named = (title: string | undefined) => {
  const name = fileName(title);
  return name ? `“${name}”` : "a file";
};
const at = (handle: string | null | undefined) => (handle ? `@${handle}` : "Someone");

/** One notice for everything one person asks: more files never make more notices. */
export const askNoticeKey = (from: string) => `handover ask ${from}`;
export function askNotice(from: string, asks: readonly HandOverAsk[]): Notice {
  const [a] = asks as [HandOverAsk];
  const what = asks.length === 1 ? named(a.title) : `${asks.length} files`;
  return { app: a.app, key: askNoticeKey(from), title: `${at(a.byHandle)} wants to hand ${what} over to you`, body: "Accept or decline it in Alto Home.", path: "/", at: Math.max(...asks.map((x) => x.at)) };
}
type About = { app: string; file: string; title?: string; at: number };
/** Who the file went to, or who said no. Their handle goes from it with their account (Inbox forgetSender). */
type Who = { id: string; handle: string | null };
function fileNotice(f: About, what: string, who: Who, words: (who: string) => Pick<Notice, "title" | "body">): Notice {
  return { app: f.app, key: `handover ${what} ${f.app} ${f.file}`, ...words(at(who.handle)), path: `/a/${encodeURIComponent(f.app)}/${encodeURIComponent(f.file)}`, at: f.at, person: { id: who.id, gone: words(at(null)) } };
}
export const handedNotice = (f: About, to: Who) => fileNotice(f, "answer", to, (who) => ({ title: `${who} owns ${named(f.title)} now`, body: "You're an editor. Its address changed; invite links still work." }));
export const declinedNotice = (f: About, to: Who) => fileNotice(f, "answer", to, (who) => ({ title: `${who} declined to take over ${named(f.title)}`, body: "It's still yours." }));
export const yoursNotice = (f: About, from: Who) => fileNotice(f, "answer", from, (who) => ({ title: `${named(f.title)[0]!.toUpperCase()}${named(f.title).slice(1)} is yours now`, body: `${who} handed it over and is an editor.` }));
export const willingNotice = (f: About, to: Who) => fileNotice(f, "answer", to, (who) => ({ title: `${who} would take over ${named(f.title)} after all`, body: "To hand it over, ask them again in Share." }));
export const agentsNotice = (f: About, to: Who) => fileNotice(f, "agents", to, (who) => ({ title: `Connect your agents to ${named(f.title)} again`, body: `${who} owns it now, so its address changed.` }));

/**
 * ShellEntry's /hand-overs, for the person signed in to Alto:
 *   GET  /hand-overs                          { on, handOvers }: what they are asked to take over
 *   GET  /hand-overs/file?app=&file=          what a dialog says of the file (HandOverLook), for its owner and who is asked; Declined for who declined
 *   POST /hand-overs { op, app, file, … }     op "ask" { to } (the owner), "back" { id } (the owner), "decline" { id },
 *                                             "accept" { id, keepOpen? } (keepOpen: it stays open to the web),
 *                                             "willing": who declined would take it after all, and may be asked again
 */
export async function handOverRoute(request: Request, path: string, user: string, env: Env, exports: any): Promise<Response> {
  const on = env.ALTO_HAND_OVER === "1";
  if (path === "/hand-overs" && request.method === "GET") {
    const asks: HandOverAsk[] = on ? await exports.Inbox.getByName(user).handOvers() : [];
    const batch = didBatch(exports);
    return json({ on, handOvers: await Promise.all(asks.map(async ({ to: _t, from: _f, ...a }) => ({ ...a, app: await batch.publicDid(a.app) }))) });
  }
  const look = path === "/hand-overs/file" && request.method === "GET";
  if (!look && !(path === "/hand-overs" && request.method === "POST")) return fail("not-found", "Not found", 404);
  const b: Record<string, unknown> | null | undefined = look ? Object.fromEntries(new URL(request.url).searchParams) : ((await jsonBody(request)) as Record<string, unknown> | null | undefined);
  const app = typeof b?.app === "string" ? b.app : "";
  const ref = typeof b?.file === "string" ? parseLiveWorkerId(b.file) : null;
  if (!parseDid(app) || !ref || ref.host !== "cloud") return fail("bad-request", "Name the file: { app, file }.", 400);
  const kept = await storageDid(exports, app);
  const runner = appRunner(exports, kept, { className: ref.name, name: ref.key });
  const answer = (r: object | No) => ("error" in r ? fail((r as No).error, (r as No).message, (r as No).status) : json(r));
  if (look) return on ? answer(await runner.platformHandOverLook(user)) : fail("off", OFF, 404);
  const op = b!.op;
  if ((op === "ask" || op === "accept") && !on) return fail("off", OFF, 404);
  if (op === "ask") return typeof b!.to === "string" && b!.to ? answer(await runner.platformHandOverAsk(user, b!.to)) : fail("bad-request", "Say who is to have it: { to }.", 400);
  if (op === "willing") return answer(await runner.platformHandOverWilling(user));
  const id = b!.id;
  if (typeof id !== "string" || !id || (op !== "back" && op !== "decline" && op !== "accept")) return fail("bad-request", "Send { op, app, file, id }.", 400);
  const r: { ok: true } | No = op === "accept" ? await runner.platformHandOverAccept(user, id, b!.keepOpen === true) : await runner.platformHandOverEnd(user, id, op);
  // Who was asked, and it is over at the file: gone from their Home too.
  if ("error" in r && r.error === "no-ask") await exports.Inbox.getByName(user).dropHandOver(kept, b!.file as string, id);
  return answer(r);
}
