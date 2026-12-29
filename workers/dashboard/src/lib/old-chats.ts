// The conversations of Alto's own chat (chats.ts), for the Chat app to show, take into the person's account, or delete.
// They are in the shell's own database in this browser, which no app can read, and no page of Alto's shows them any more, so
// Chat asks for them with a message of its own, alto:old-chats, that the SDK doesn't have: any other app is refused
// (sandbox.ts).
//
// What Chat asks and hears is OldChatsAsk and the answers below, which it imports, so neither side changes alone.
//
// They are told to the account they belong to, and to no other: not even that there are any. Those kept before Alto wrote
// down whose they are are nobody's until the person says that they are theirs: Chat asks, and till then hears only that
// there are some.
//
//   {}                        what is here of theirs: each one's id and when it was last added to; `unsure`: there are others,
//                             nobody's yet, that may be theirs
//   { mine: true | false }    the person's answer to that: from now on those are this account's alone, or not told to it.
//                             "undo" takes the no back. Answers as {} does
//   { take: true }            what they are, the newest first
//   { take: id }              one of them, whole; with `move`, Chat may change the draft it is about from then on
//   { drop: [{ id, at }] }    asks the person whether these may go, in Alto's own dialog, by Alto's own list of them: `may`
//   { drop: { id, at } }      deletes one of those they said yes to, once, if nothing was added to it since `at`. Any other
//                             stays, and the answer says `refused`: so every single one of Chat's builds to 0.0.15, which
//                             asked in their own words. Answers what is here then
//
// Taking needs a sure press in Chat (first-open.ts framePresses), or, where the browser doesn't say where a press was, a
// yes to Alto. Either holds as long as Chat stays open; a no, until the next sure press. Deleting needs their yes in every
// browser: a press alone doesn't say which.
import { deleteChat, freeChats, getChat, listChats, sayWhose, type Chat } from "./chats";
import { CloudError } from "../platform/cloud/request";
import { loadAccount } from "../account/session";
import { getDevApp, letIntoDraft } from "../developer/dev-apps";
import { TELLS_PRESS, type FramePresses } from "./first-open";
import { anyEarly, earlyHere } from "./person-here";
import { fileName } from "./shown-name";

/** The Chat app, by its DID. */
const CHAT = "did:web:alto-os.com:apps:chat";
export const mayTakeChats = (did: string) => did === CHAT;

/** One that is here, and when it was last added to. */
export type OldChatHere = { id: string; at: number };
export type OldChatsAsk = { take?: undefined; drop?: undefined; mine?: boolean | "undo" } | { take: true } | { take: string; move?: true } | { drop: OldChatHere[] } | { drop: OldChatHere };
/** What {} and a drop answer. */
export type OldChatsHere = { here: OldChatHere[]; unsure?: true; refused?: true; may?: boolean };

const isHere = (v: unknown): v is OldChatHere => !!v && typeof v === "object" && typeof (v as OldChatHere).id === "string" && typeof (v as OldChatHere).at === "number";
const real = (c: Chat) => c.messages.length > 0;
/**
 * Whether this browser has any that aren't known to be somebody's, for what is said while nobody is signed in. "some": an
 * account was here before, so it isn't said that they go to whoever signs in: one new here isn't asked (unsureOf).
 */
export const hasOldChats = async (): Promise<"anybody's" | "some" | undefined> => ((await freeChats()).length ? ((await anyEarly()) ? "some" : "anybody's") : undefined);
/** Whether there are some that `user` is to be asked about. Nobody could add one since Dec 25, 2026: an account new here since (person-here.ts earlyHere) isn't whose they are, where another was here before. */
const unsureOf = async (user: string): Promise<boolean> => (await freeChats(user)).length > 0 && (await earlyHere(user));
/** `count`: what Chat's builds to 0.0.9 read. */
const count = async (user: string): Promise<OldChatsHere & { count: number }> => {
  const unsure = await unsureOf(user);
  const here = (await listChats(user)).filter(real).map(({ id, at }) => ({ id, at }));
  return { count: here.length, here, ...(unsure && { unsure }) };
};

/** Alto's questions to the person (press-question.ts), each put once they see Chat; false for a no. */
export interface ChatsAsk {
  read(): Promise<boolean>;
  /** Whether those from before are theirs, where the browser doesn't say that they pressed it. */
  mine(): Promise<boolean>;
  drop(titles: readonly string[]): Promise<boolean>;
}

/**
 * Chat's calls in one launch, `did` its DID and `user` whose it is: what the person allowed is kept here, and gone with it.
 * Once somebody else is signed in, or nobody, it gets nothing more: its page is still the one of the person before.
 */
export function oldChats(did: string, user: string, presses: FramePresses, ask: ChatsAsk): (what: Record<string, unknown>) => Promise<Record<string, unknown>> {
  let read = false;
  const still = async (fresh = false) => {
    const now = await loadAccount(fresh);
    if (now.status !== "signed-in" || now.user.id !== user) throw new CloudError("other-user", "Somebody else is signed in now. Reload Alto.");
  };
  /** When they said no to reading. */
  let no: number | undefined;
  let asking: Promise<boolean> | undefined;
  const mayRead = async (): Promise<boolean> => {
    if (read) return true;
    await presses.settled();
    if ((presses.latest()?.last ?? -Infinity) > (no ?? -Infinity)) return (read = true);
    if (TELLS_PRESS || no !== undefined) return false;
    asking ??= ask.read().then((yes) => {
      asking = undefined;
      if (!yes) no = performance.now();
      return (read ||= yes);
    });
    return asking;
  };
  /** Those they said may go, and of when. */
  const going = new Map<string, number>();
  let choosing = false;
  const choose = async (list: unknown[]): Promise<OldChatsHere> => {
    if (choosing) return { ...(await count(user)), may: false };
    choosing = true;
    try {
      const wanted = new Map(list.flatMap((c) => (isHere(c) ? [[c.id, c.at] as const] : [])));
      const chats = (await listChats(user)).filter((c) => real(c) && wanted.get(c.id) === c.at);
      const may = chats.length > 0 && (await ask.drop(chats.map((c) => fileName(c.title) ?? "A conversation")));
      await still();
      if (may) for (const { id, at } of chats) going.set(id, at);
      return { ...(await count(user)), may };
    } finally {
      choosing = false;
    }
  };
  return async ({ take, drop, move, mine }) => {
    await still();
    if (typeof mine === "boolean" || mine === "undo") {
      await presses.settled();
      if (TELLS_PRESS && !presses.latest()) throw new CloudError("needs-user-gesture", "Whose conversations they are is only the person's to say.");
      if (mine === true && !(await unsureOf(user))) return count(user);
      // Its yes is one to reading them too.
      if (mine === true && !TELLS_PRESS && !(read = await ask.mine())) return count(user);
      // Asked anew: this tab may not have heard yet that somebody else signed in, in another.
      await still(true);
      await sayWhose(user, mine);
      return count(user);
    }
    if (Array.isArray(drop)) return choose(drop);
    if (drop !== undefined) {
      if (!isHere(drop) || going.get(drop.id) !== drop.at) return { ...(await count(user)), refused: true };
      going.delete(drop.id);
      await deleteChat(drop.id, drop.at, user);
      return count(user);
    }
    if (take === undefined) return count(user);
    // One that may go may be read: Chat compares it with the account first.
    if (!(typeof take === "string" && going.has(take) && move !== true) && !(await mayRead())) throw new CloudError("needs-user-gesture", "Conversations are read or moved only from your press.");
    await still();
    if (take === true) {
      const chats = (await listChats(user)).filter(real).map(({ id, title, at }) => ({ id, title, at }));
      // `ids`: what Chat's builds to 0.0.4 read.
      return { chats, ids: chats.map((c) => c.id).reverse() };
    }
    const chat = typeof take === "string" ? await getChat(take, user) : undefined;
    if (!chat) return {};
    const draft = typeof chat.custom?.app === "string" ? await getDevApp(chat.custom.app) : undefined;
    if (draft && move === true) await letIntoDraft(draft.id, did);
    return { chat: { id: chat.id, title: chat.title, custom: chat.custom, at: chat.at, messages: chat.messages, ...(draft && { made: { id: draft.id, name: draft.name } }) } };
  };
}
