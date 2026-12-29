// What a tab is drawn and closed with, wherever it is drawn: in the strip (layout.tsx), in all tabs (all-tabs.tsx) and in More (shell/panels/more-panel.tsx).
import { useNavigate } from "react-router";
import { abandon } from "../../lib/opening";
import { NEW_TAB_ID } from "./tab-ids";
import { closeTab, lastUsedTab, type useTabInfo } from "./tabs";
import { AppIcon } from "../../components/app-icon";
import { Icon } from "../../components/icon";

/** A tab's picture: its app's icon, on a file of the app too, as a browser has a site's on each of its pages. */
export function TabIcon({ info, name, id, size }: { info: ReturnType<typeof useTabInfo>; name: string; id: string; size: number }) {
  // A new tab's is a plus, as Base's TabStrip has it.
  if (id === NEW_TAB_ID) return <Icon name="add-01" size={size} />;
  // What it is of isn't read yet, for a moment as Alto starts: only its place, not a letter that an icon then takes the place of.
  if (!info) return <span className="size-(--icon) flex-none" aria-hidden />;
  return <AppIcon name={name} icon={info.icon} appKey={info.appKey} />;
}

/** Where a tab's link goes. */
export const tabHref = (id: string) => `/apps/${id}` as const;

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
