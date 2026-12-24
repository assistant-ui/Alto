// The conversations of Alto's own chat (chats.ts), for the Chat app to take into the person's account. They are in the
// shell's own database in this browser, which no app can read, so Chat asks for them with a message of its own,
// alto:old-chats, that the SDK doesn't have: any other app is refused (sandbox.ts). Nothing here changes them: they stay
// in this browser, with that chat.
//
//   {}             how many there are
//   { take: true } the ids of all of them, the oldest first, from the person's press on Chat's question alone
//   { take: id }   one of them, once that press was given. Chat may change the draft it is about from then on.
import { getChat, listChats, type Chat } from "./chats";
import { CloudError } from "./cloud";
import { getDevApp, letIntoDraft } from "./dev-apps";

/** The Chat app, by its DID. */
const CHAT = "did:web:alto-os.com:apps:chat";
export const mayTakeChats = (did: string) => did === CHAT;

const real = (c: Chat) => c.messages.length > 0;

export async function oldChatsCall(did: string, take: unknown, allowed: boolean): Promise<Record<string, unknown>> {
  if (take === undefined) return { count: (await listChats()).filter(real).length };
  if (!allowed) throw new CloudError("needs-user-gesture", "Conversations move only from your press.");
  if (take === true) return { ids: (await listChats()).filter(real).map((c) => c.id).reverse() };
  const chat = typeof take === "string" ? await getChat(take) : undefined;
  if (!chat) return {};
  const draft = typeof chat.custom?.app === "string" ? await getDevApp(chat.custom.app) : undefined;
  if (draft) await letIntoDraft(draft.id, did);
  return { chat: { id: chat.id, title: chat.title, at: chat.at, messages: chat.messages, ...(draft && { made: { id: draft.id, name: draft.name } }) } };
}
