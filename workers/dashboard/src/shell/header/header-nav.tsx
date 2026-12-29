// Where the shell's pages are named. Explore, Apps and Agents are pages with no tab (shell/tabs/tab-ids.ts PAGE_PATHS), as Home is,
// and Chat and Library are apps, which open in tabs of their own (pages/chat-open.tsx, pages/browse-open.tsx); they are picked in the sidebar, under New,
// from a phone's menu (both nav-sidebar.tsx), and Explore from a new tab's page too (shell/tabs/new-tab-pane.tsx). Two are not
// listed here: Agents, which is in Settings (shell/settings/settings.tsx AgentsSection), so that it isn't that visible (Simon, Dec 28, 2026), and Apps, which Search has (shell/search/results.tsx).
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { AgentDots } from "../../agents/sessions/agent-dots";
import { pickedApp, useAssistant } from "../../agents/assistant/assistant";
import { useStorePlace } from "../../lib/store-role";
import { isBrowseApp } from "../../lib/public-apps";
import { LIBRARY_PATH, STORE_PATH } from "../tabs/tab-ids";
import type { DrawnAt } from "../tabs/live-tab";
import { useTabInfo } from "../tabs/tabs";
import { activeAppId } from "../tabs/navigation/addresses";
import { AppIcon } from "../../components/app-icon";
import { Icon } from "../../components/icon";

/** `drawn`: it has a picture (shell/tabs/live-tab.tsx); an app's page has none, and shows its icon. */
type Page = { href: string; name: string; media: ReactNode; selected: boolean; drawn?: DrawnAt };

/** The shell's pages, in their order. */
export function usePages(): Page[] {
  const { pathname } = useLocation();
  const assistant = useAssistant();
  const store = useStorePlace();
  const front = useTabInfo(activeAppId(pathname) ?? "");
  /** Whether the tab in front is this app itself, not a file of it. */
  const inFront = (did: string | undefined) => !!did && front?.app?.did === did && !front.file;
  const at = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  return [
    // An app that is the store is this page, with its own icon.
    { href: STORE_PATH, name: store.name, media: store.did ? <AppIcon name={store.name} icon={store.icon} appKey={store.appKey} /> : <Icon name="discover-circle" />, selected: pathname === STORE_PATH || inFront(store.did), drawn: STORE_PATH },
    // A new conversation with the assistant: the agent's two dots, by the name of the app the person picked for it.
    { href: "/chat", name: pickedApp(assistant) ? assistant!.name : "Chat", media: <AgentDots />, selected: at("/chat") || inFront(assistant?.did) },
    { href: LIBRARY_PATH, name: "Library", media: <Icon name="library" />, selected: at(LIBRARY_PATH) || (isBrowseApp(front?.app?.did) && !front?.file) },
  ];
}
