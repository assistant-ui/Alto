// The person's apps as tiles: a picture over its name, as a new tab's page (shell/tabs/new-tab-pane.tsx) and Apps (pages/apps.tsx) have them.
import { useEffect, useMemo, useState, type ComponentProps, type MouseEvent, type ReactNode } from "react";
import { useAssistant } from "../agents/assistant/assistant";
import type { AppSummary } from "../apps/records/model";
import { listApps, onAppsChanged } from "../apps/records/store";
import { openApp } from "../files/opening/open-app";
import { appPin } from "../lib/pinned";
import { isExploreApp } from "../lib/public-apps";
import { useRemovals } from "../lib/remove-app";
import { useStorePlace } from "../lib/store-role";
import type { Where } from "../shell/search/results";
import { AppIcon } from "./app-icon";
import { FileName } from "./file-name";
import { iconLift } from "./looks";

export type Thing = { key: string; name: string; /** A file's, shown after its name (file-name.tsx). */ ext?: string; picture: ReactNode; open: () => Promise<Where | undefined> };

export const appThing = (app: AppSummary): Thing => ({
  key: appPin(app.id),
  name: app.name,
  picture: <AppIcon name={app.name} icon={app.icon} appKey={app.key} />,
  open: async () => {
    const tab = await openApp(app.id);
    return tab ? { tab } : undefined;
  },
});

/** The person's apps, but for those the shell has places of its own for: the assistant's and the store's. Undefined until they are read. */
export function useApps(): AppSummary[] | undefined {
  const { removing } = useRemovals();
  const assistant = useAssistant()?.did;
  const store = useStorePlace().did;
  const [listed, setApps] = useState<AppSummary[]>();
  useEffect(() => {
    const read = () => void listApps().then(setApps, () => setApps([]));
    read();
    return onAppsChanged(read);
  }, []);
  return useMemo(() => listed?.filter((a) => !removing.has(a.id) && a.bundleId !== store && a.bundleId !== assistant && !isExploreApp(a.bundleId)), [listed, removing, store, assistant]);
}

// A thing's tile: its picture, as large as the list around it says (--icon), over its name.
const tile = `w-full h-auto flex flex-col items-center gap-2 pt-3 pb-2 px-1 border-0 rounded-[14px] bg-transparent text-ink text-ui leading-ui [font-family:inherit] font-normal outline-none active:bg-kit-press ${iconLift}`;

export function Tile({ thing, onPick, ...button }: { thing: Pick<Thing, "name" | "ext" | "picture">; onPick: (e: MouseEvent) => void } & Pick<ComponentProps<"button">, "onContextMenu" | "onPointerDown">) {
  return (
    <button type="button" className={tile} onClick={onPick} {...button}>
      {thing.picture}
      <span className="flex-none max-w-full overflow-hidden text-ellipsis whitespace-nowrap"><FileName name={thing.name} ext={thing.ext} /></span>
    </button>
  );
}
