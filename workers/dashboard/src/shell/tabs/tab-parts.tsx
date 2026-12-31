// What a tab is drawn and closed with, wherever it is drawn: in the strip, in all tabs and in More.
import { useNavigate } from "react-router";
import { mayClose } from "./close-ask";
import { activeAppId } from "./navigation/addresses";
import { abandon } from "./opening";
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

/**
 * Closes the tabs `ids` as the person asked, once that loses no work of theirs or they said so (mayClose); the one
 * shown gives way to the last one used, or Home. `going` runs right before they close.
 */
export function useCloseTab() {
  const navigate = useNavigate();
  return async (ids: readonly string[], going?: () => void) => {
    const closing = await mayClose(ids);
    if (!closing.length) return;
    going?.();
    // The one shown goes last: nothing is left then to show in its place but what stays.
    const front = activeAppId(window.location.pathname);
    for (const id of [...closing.filter((id) => id !== front), ...closing.filter((id) => id === front)]) {
      // A tab closed as it wakes doesn't come back when its app paints.
      abandon(id);
      closeTab(id);
      if (id === front) {
        const next = lastUsedTab(id);
        navigate(next ? tabHref(next) : "/");
      }
    }
  };
}
