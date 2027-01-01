// The person's assistant: the app that holds the "assistant" role (app-roles.ts), picked in Settings under Roles. Alto opens
// it in a panel beside what is open (shell/sidebar/sidebar.tsx): from the corner, the top bar and a key. With none picked,
// signed out, or where the app isn't on this device, it is Chat, which comes with Alto (public-apps.ts CHAT_ENTRY).
import { useMemo } from "react";
import { mayChange } from "../../apps/drafts/draft-changers";
import type { EmbedOf } from "../../../../../packages/shell/src/embeds";
import { ROLES } from "../../../../../packages/app-bundle/src/app-roles";
import { CHAT_ENTRY } from "../../apps/catalog/public-apps";
import { pickedApp, roleHolder, type Holder } from "../../account/role-holder";
import { plainName } from "../../../../../packages/protocol/src/shown-name";
import { HOME_ID, NEW_TAB_ID } from "../../shell/tabs/tab-ids";
import { STORE_NAME } from "../../name";
import { useTabInfo, useTabOffer, useTabSelection } from "../../shell/tabs/tabs";
import { history, type History } from "./history";
import type { AppOffer } from "./offers";
import { fromTable } from "alto-ui/from-table";

/** What the role is called inside a sentence ("your assistant"). */
export const ROLE_WORD = ROLES.assistant.title.toLowerCase();

/** The event that opens the panel, or closes it (shell/sidebar/sidebar.tsx): its detail says which, "toggle" for the other than it is. */
export const TOGGLE_CHAT = "alto:toggle-chat";
export type ChatTo = "open" | "close" | "toggle";
const tellChat = (to: ChatTo) => () => void window.dispatchEvent(new CustomEvent<ChatTo>(TOGGLE_CHAT, { detail: to }));
/** Opens the assistant's panel, or closes it, from anywhere in the shell: the corner, the top bar, the key. An app does only by the person's press in it (sandbox.ts alto:assistant-key, and openChat for alto.experimental.assistant.open). */
export const toggleChat = tellChat("toggle");
/** Opens it if it is closed. */
export const openChat = tellChat("open");
/** Closes it if it is open. */
export const closeChat = tellChat("close");

/** ⌘. or Ctrl+., the assistant's key. Shift may be down: some keyboards have the period there. */
export const isAssistantKey = (e: KeyboardEvent) => e.key === "." && (e.metaKey || e.ctrlKey) && !e.altKey;

/** The person's assistant, as the shell shows it. `own`: Chat, for a person who picked none: it has Alto's face and is asked by Alto's name. */
export type Assistant = Holder;

export const assistantRole = roleHolder("assistant", () => CHAT_ENTRY);
/** The assistant now, outside React. */
export const assistantNow = assistantRole.now;
/** Whether the app `did` is the person's assistant; `now` asks the account first, as another window or device may have changed it. */
export const isAssistant = assistantRole.is;
/** The person's assistant; undefined until that is read. */
export const useAssistant = assistantRole.use;
/** The same for its name and picture alone: until it is read, who it was here last. */
export const useAssistantShown = assistantRole.useShown;
/** Reads the role from the account again, as the panel opens: one taken away on another device is out. */
export const recheckAssistant = assistantRole.recheck;

export { pickedApp };
/** What its buttons say: "Ask" and the name of the app the person picked, or Alto's. */
export const askName = (assistant: Assistant | null | undefined) => `Ask ${pickedApp(assistant) ? assistant!.name : "Alto"}`;

// --- The glance: what the assistant sees of what the person has in front, while its panel is open. This is all of it.

/** The longest name that goes. */
const MAX_NAME = 200;

/** What is in front, as the assistant hears it: @alto-os/sdk's AssistantContext, and what is selected there. */
export interface Glance {
  context: { app: { did: string; name: string }; file?: { name: string }; draft?: string } | null;
  selection: ReturnType<EmbedOf["selection"]["get"]>;
  /** What the app there offers the assistant to work with (offers.ts). */
  offer: AppOffer | null;
}
const NOTHING: Glance = { context: null, selection: null, offer: null };
/** Alto's own pages it sees, by name and never what is on them: each stands where an app would, under Alto's DID. */
const ALTO = "did:web:alto-os.com";
const altoPage = (name: string): Glance => ({ context: { app: { did: ALTO, name } }, selection: null, offer: null });
const PAGES: Readonly<Record<string, Glance>> = {
  [HOME_ID]: altoPage("Home"),
  [NEW_TAB_ID]: altoPage("New tab"),
  "page-explore": altoPage(STORE_NAME),
  "page-agents": altoPage("Agents"),
  "page-apps": altoPage("Apps"),
};
/** Whether what it sees is one of Alto's own pages, whose name is a word like any other (Home). */
export const seesAltoPage = (context: Glance["context"]) => Object.values(PAGES).some((page) => page.context === context);

/**
 * What `assistant` sees of tab `id`, the one in front (the main window's): its app, its file's name, a draft it may change,
 * and what its app says is selected. Never the file's address, which has the person's handle and folders, its content, or
 * another tab. With what its app offers (offers.ts), the assistant works in the file, once the person said so. Of Alto's own pages that are tabs (PAGES), their name; nothing for any other.
 */
export function useGlance(id: string | undefined, assistant: Pick<Assistant, "did" | "app">): Glance {
  const tab = useTabInfo(id ?? "");
  const said = useTabSelection(id ?? "");
  const offer = useTabOffer(id ?? "") ?? null;
  const { did, name } = tab?.app ?? {};
  const file = tab?.fileTitle;
  const draft = tab?.draft && assistant.app && mayChange(assistant.app, tab.draft) ? tab.draft.id : undefined;
  const page = fromTable(PAGES, id ?? "");
  return useMemo(() => {
    if (page) return page;
    if (!did || name === undefined) return NOTHING;
    const app = { did, name: plainName(name, MAX_NAME) };
    return {
      context: { app, ...(file && { file: { name: plainName(file, MAX_NAME) } }), ...(draft && { draft }) },
      selection: said ? { ...said, app } : null,
      offer,
    };
  }, [page, did, name, file, draft, said, offer]);
}

/** What the panel's frame hears (sandbox.ts alto:assistant-context): the glance while the panel is open, else nothing. */
export interface Front {
  get(): Glance;
  set(next: Glance | null): void;
  subscribe(fn: () => void): () => void;
  /** And what Chat says there of the conversations it has. */
  history: History;
}
export function front(): Front {
  let now = NOTHING;
  const heard = new Set<() => void>();
  return {
    get: () => now,
    set(next) {
      now = next ?? NOTHING;
      for (const fn of heard) fn();
    },
    subscribe(fn) {
      heard.add(fn);
      return () => void heard.delete(fn);
    },
    history: history(),
  };
}
