// The person's assistant: the app that holds the "assistant" role (app-roles.ts), picked in Settings under Roles. Alto opens
// it in a panel beside what is open (shell/sidebar/sidebar.tsx): from the corner, the top bar and a key. With none picked,
// signed out, or where the app isn't on this device, it is Chat, which comes with Alto (public-apps.ts CHAT_ENTRY).
import { useMemo } from "react";
import { mayChange } from "../../apps/drafts/draft-changers";
import type { EmbeddedSelection } from "../../runtime/sandbox/embeds";
import { ROLES } from "../../../../../packages/app-bundle/src/app-roles";
import { CHAT_ENTRY } from "../../lib/public-apps";
import { pickedApp, roleHolder, type Holder } from "../../lib/role-holder";
import { plainName } from "../../lib/shown-name";
import { HOME_ID, NEW_TAB_ID } from "../../shell/tabs/tab-ids";
import { STORE_NAME } from "../../name";
import { useTabInfo, useTabSelection } from "../../shell/tabs/tabs";
import { history, type History } from "./history";

/** What the role is called inside a sentence ("your assistant"). */
export const ROLE_WORD = ROLES.assistant.title.toLowerCase();

/** The event that opens the panel, or closes it (shell/sidebar/sidebar.tsx). */
export const TOGGLE_CHAT = "alto:toggle-chat";
const tellChat = (close: boolean) => void window.dispatchEvent(new CustomEvent(TOGGLE_CHAT, { detail: { close } }));
/** Opens the assistant's panel, or closes it, from anywhere in the shell: the corner, the top bar, the key. No message from an app does but the key's (sandbox.ts alto:assistant-key). */
export const toggleChat = () => tellChat(false);
/** Closes it if it is open. */
export const closeChat = () => tellChat(true);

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
  selection: EmbeddedSelection | null;
}
const NOTHING: Glance = { context: null, selection: null };
/** Alto's own pages it sees, by name and never what is on them: each stands where an app would, under Alto's DID. */
const ALTO = "did:web:alto-os.com";
const altoPage = (name: string): Glance => ({ context: { app: { did: ALTO, name } }, selection: null });
const PAGES: Readonly<Record<string, Glance>> = {
  [HOME_ID]: altoPage("Home"),
  [NEW_TAB_ID]: altoPage("New tab"),
  "page-explore": altoPage(STORE_NAME),
  "page-agents": altoPage("Agents"),
  "page-apps": altoPage("Apps"),
};

/**
 * What `assistant` sees of tab `id`, the one in front (the main window's): its app, its file's name, a draft it may change,
 * and what its app says is selected. Never the file's address, which has the person's handle and folders, its content, or
 * another tab. Of Alto's own pages that are tabs (PAGES), their name; nothing for any other.
 */
export function useGlance(id: string | undefined, assistant: Pick<Assistant, "did" | "app">): Glance {
  const tab = useTabInfo(id ?? "");
  const said = useTabSelection(id ?? "");
  const { did, name } = tab?.app ?? {};
  const file = tab?.fileTitle;
  const draft = tab?.draft && assistant.app && mayChange(assistant.app, tab.draft) ? tab.draft.id : undefined;
  const page = Object.hasOwn(PAGES, id ?? "") ? PAGES[id!] : undefined;
  return useMemo(() => {
    if (page) return page;
    if (!did || name === undefined) return NOTHING;
    const app = { did, name: plainName(name, MAX_NAME) };
    return {
      context: { app, ...(file && { file: { name: plainName(file, MAX_NAME) } }), ...(draft && { draft }) },
      selection: said ? { ...said, app } : null,
    };
  }, [page, did, name, file, draft, said]);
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
