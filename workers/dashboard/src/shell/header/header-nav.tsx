// Where the shell's pages are named. Explore, Apps and Agents are pages with no tab (PAGE_PATHS), as Home is,
// and Chat and Library are apps, which open in tabs of their own; they are picked in the sidebar, under New (`first`) and under its lists (`last`),
// from a phone's menu, and Explore from a new tab's page too. Two are not
// listed here: Agents, which is in Settings (AgentsSection), so that it isn't that visible (Simon, Dec 28, 2026), and Apps, which Search has.
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { AgentDots } from "../../agents/sessions/agent-dots";
import { pickedApp, useAssistantShown } from "../../agents/assistant/assistant";
import { useStorePlace } from "../../apps/catalog/store-role";
import { isBrowseApp } from "../../apps/catalog/public-apps";
import { DOCS, DOCS_NAME } from "../../name";
import { LIBRARY_PATH, STORE_PATH } from "../tabs/tab-ids";
import type { DrawnAt } from "../tabs/live-tab";
import { useTabInfo } from "../tabs/tabs";
import { activeAppId } from "../tabs/navigation/addresses";
import { AppIcon } from "../../components/app-icon";
import { Icon } from "../../components/icon";

/** `picked`: the name is that of an app the person picked for it, so it isn't translated with the page. `drawn`: it has a picture; an app's page has none, and shows its icon. */
type Page = { href: string; name: string; picked?: boolean; media: ReactNode; selected: boolean; drawn?: DrawnAt };

/** The shell's pages, in their order. */
export function usePages(): { first: Page[]; last: Page[] } {
  const { pathname } = useLocation();
  const assistant = useAssistantShown();
  const store = useStorePlace();
  const front = useTabInfo(activeAppId(pathname) ?? "");
  /** Whether the tab in front is this app itself, not a file of it. */
  const inFront = (did: string | undefined) => !!did && front?.app?.did === did && !front.file;
  const at = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  const first: Page[] = [
    // An app that is the store is this page, with its own icon.
    { href: STORE_PATH, name: store.name, picked: !store.ours, media: store.did ? <AppIcon name={store.name} icon={store.icon} appKey={store.appKey} /> : <Icon name="discover-circle" />, selected: pathname === STORE_PATH || inFront(store.did), drawn: STORE_PATH },
    // A new conversation with the assistant: the agent's two dots, by the name of the app the person picked for it.
    { href: "/chat", name: pickedApp(assistant) ? assistant!.name : "Chat", picked: !!pickedApp(assistant), media: <AgentDots />, selected: at("/chat") || inFront(assistant?.did) },
    { href: LIBRARY_PATH, name: "Library", media: <Icon name="library" />, selected: at(LIBRARY_PATH) || (isBrowseApp(front?.app?.did) && !front?.file) },
  ];
  const last: Page[] = [
    { href: DOCS, name: DOCS_NAME, media: <Icon name="book-open-01" />, selected: at(DOCS), drawn: DOCS },
    { href: "/trash", name: "Trash", media: <Icon name="delete-02" />, selected: pathname === "/trash", drawn: "/trash" },
  ];
  return { first, last };
}
