// The conversations of Alto's own chat (chats.ts), for the Chat app to show, take into the person's account, or delete.
// They are in the shell's own database in this browser, which no app can read, and no page of Alto's shows them any more, so
// Chat asks for them with a message of its own, alto:old-chats, that the SDK doesn't have: any other app is refused
// (sandbox.ts). All but the first need the person's press on what Chat offers, once a launch (`allowed`).
//
// What Chat asks and hears is OldChatsAsk and the answers below, which it imports, so neither side changes alone.
//
//   {}                        what is here: each one's id and when it was last added to
//   { take: true }            what they are, the newest first
//   { take: id }              one of them, whole; with `move`, Chat may change the draft it is about from then on
//   { drop: { id, at }, asked: true }   deletes one, which the person said in Chat's own question, if nothing was added to
//                             it since `at`. Answers what is here then
//   { drop }                  without `asked` nothing is deleted, and the answer says `refused`. Chat 0.0.6 asked for this by
//                             itself after a move, which cut long steps, and it goes on with the next one; a person's own
//                             Delete in 0.0.6 to 0.0.8 looks the same, so it deletes nothing there either
import { deleteChat, getChat, listChats, type Chat } from "./chats";
import { CloudError } from "./cloud";
import { getDevApp, letIntoDraft } from "./dev-apps";

/** The Chat app, by its DID. */
const CHAT = "did:web:alto-os.com:apps:chat";
export const mayTakeChats = (did: string) => did === CHAT;

/** One that is here, and when it was last added to. */
export type OldChatHere = { id: string; at: number };
export type OldChatsAsk = { take?: undefined; drop?: undefined } | { take: true } | { take: string; move?: true } | { drop: OldChatHere; asked: true };
/** What {} and a drop answer. */
export type OldChatsHere = { here: OldChatHere[]; refused?: true };

const real = (c: Chat) => c.messages.length > 0;
/** Whether this browser has any. */
export const hasOldChats = async (): Promise<boolean> => (await listChats()).some(real);
/** `count`: what Chat's builds to 0.0.9 read. */
const count = async (): Promise<OldChatsHere & { count: number }> => {
  const here = (await listChats()).filter(real).map(({ id, at }) => ({ id, at }));
  return { count: here.length, here };
};

export async function oldChatsCall(did: string, { take, drop, asked, move }: Record<string, unknown>, allowed: boolean): Promise<Record<string, unknown>> {
  if (take === undefined && drop === undefined) return count();
  if (!allowed) throw new CloudError("needs-user-gesture", "Conversations are read, moved or deleted only from your press.");
  if (drop !== undefined) {
    const { id, at } = (drop ?? {}) as { id?: unknown; at?: unknown };
    if (asked === true && typeof id === "string" && typeof at === "number") await deleteChat(id, at);
    else return { ...(await count()), refused: true };
    return count();
  }
  if (take === true) {
    const chats = (await listChats()).filter(real).map(({ id, title, at }) => ({ id, title, at }));
    // `ids`: what Chat's builds to 0.0.4 read.
    return { chats, ids: chats.map((c) => c.id).reverse() };
  }
  const chat = typeof take === "string" ? await getChat(take) : undefined;
  if (!chat) return {};
  const draft = typeof chat.custom?.app === "string" ? await getDevApp(chat.custom.app) : undefined;
  if (draft && move === true) await letIntoDraft(draft.id, did);
  return { chat: { id: chat.id, title: chat.title, custom: chat.custom, at: chat.at, messages: chat.messages, ...(draft && { made: { id: draft.id, name: draft.name } }) } };
}
