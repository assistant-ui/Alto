// Where the shell's pages are named. Home, which is Alto, is the first tab, always there (Layout.tsx HomeTab). The others, Agents, Explore and
// Library, each open as a tab (lib/tab-ids.ts PAGE_TABS), so the strip is where an open one shows; they are picked
// from a new tab's page (start/NewTabPane.tsx), and from a phone's menu (NavSidebar.tsx NavMenu). They are named in
// one place only at a time: never as a link beside their own tab. Chat is not one of them: it opens in a tab too, and
// the assistant's face has it.
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { useStorePlace } from "../lib/store-role";
import { STORE_PATH } from "../lib/tab-ids";
import { useTabInfo } from "../lib/tabs";
import { activeAppId } from "../pages/AppView";
import { AppIcon } from "./AppIcon";
import { Icon } from "./Icon";

type Page = { href: string; name: string; media: ReactNode; selected: boolean; badge?: string };

/** The shell's pages, in their order. */
export function usePages(): Page[] {
  const { pathname } = useLocation();
  const store = useStorePlace();
  const front = useTabInfo(activeAppId(pathname) ?? "");
  const at = (path: string) => pathname === path || pathname.startsWith(`${path}/`);
  /** Whether the tab in front is this app itself, not a file of it. */
  const inFront = (did: string | undefined) => !!did && front?.app?.did === did && !front.file;
  return [
    { href: "/agents", name: "Agents", media: <Icon name="robot-01" />, selected: at("/agents"), badge: "Beta" },
    // An app that is the store is this page, with its own icon.
    { href: STORE_PATH, name: store.name, media: store.did ? <AppIcon name={store.name} icon={store.icon} appKey={store.appKey} /> : <Icon name="discover-circle" />, selected: pathname === STORE_PATH || inFront(store.did) },
    { href: "/library", name: "Library", media: <Icon name="library" />, selected: at("/library") },
  ];
}
