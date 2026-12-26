// What a tab is drawn and closed with, wherever it is drawn: in the strip (Layout.tsx) and in all tabs (AllTabs.tsx).
import { useNavigate } from "react-router";
import { abandon } from "../lib/opening";
import { HOME_TAB_ID, NEW_TAB_ID, PAGE_TABS, isPageTabId } from "../lib/tab-ids";
import { closeTab, getTabPath, lastUsedTab, type useTabInfo } from "../lib/tabs";
import { AltoFace } from "./AltoFace";
import { AppIcon } from "./AppIcon";
import { FileGlyph } from "./Glyph";
import { Icon, type IconName } from "./Icon";

/** The icons of the shell's pages that open as tabs, as the pages have them where they are listed (HeaderNav.tsx). */
const PAGE_ICONS: Record<string, IconName> = { "page-agents": "robot-01", "page-explore": "discover-circle", "page-library": "library" };

/** A tab's picture: its app's icon, or for a file of the app the icon of its kind, as the sidebar, Library and Search draw a file (Glyph.tsx). */
export function TabIcon({ info, name, id, size }: { info: ReturnType<typeof useTabInfo>; name: string; id: string; size: number }) {
  // Home is Alto.
  if (id === HOME_TAB_ID) return <AltoFace size={size} />;
  // A new tab's is a plus, as Base's TabStrip has it, and a page of the shell's its own icon.
  if (id === NEW_TAB_ID) return <Icon name="add-01" size={size} />;
  if (isPageTabId(id)) return <Icon name={PAGE_ICONS[id]!} size={size} />;
  return info?.file ? <FileGlyph app={info.file} size={size} /> : <AppIcon name={name} icon={info?.icon} appKey={info?.appKey ?? id} />;
}

/** Where a tab's link goes: an app's tab, or for one of the shell's pages the page, where the person last was in it. */
export const tabHref = (id: string) => (id === HOME_TAB_ID ? "/" : isPageTabId(id) ? (getTabPath(id) ?? PAGE_TABS[id]!) : `/apps/${id}`);

/** Closes tab `id`; the one shown gives way to the last one used, or Home. */
export function useCloseTab() {
  const navigate = useNavigate();
  return (id: string, active: boolean) => {
    // A tab closed as it wakes doesn't come back when its app paints.
    abandon(id);
    closeTab(id);
    if (active) {
      const next = lastUsedTab(id);
      navigate(next ? tabHref(next) : "/");
    }
  };
}
