import { useEffect, useState } from "react";
import { NameField } from "alto-ui/name-field";
import { AppIcon } from "../../components/app-icon";
import type { InstalledApp } from "../../apps/records/model";
import { updateDevApp } from "../dev-apps";
import { devIcon, type DevApp } from "../dev-store";
import { makerName } from "../../apps/drafts/draft-changers";
import { Tool } from "./tool";

const devStatus = "dev-status flex-1 min-w-0 py-0 px-1 text-caption text-right text-muted-foreground overflow-hidden text-ellipsis whitespace-nowrap";

const devBadge = "dev-badge flex-none inline-flex items-center h-5 py-0 px-2 rounded-full bg-accent-soft text-caption leading-caption font-book text-accent-ink whitespace-nowrap data-promoted:bg-selected data-promoted:text-ink-secondary @max-[321px]:hidden";

/** The main header: the app, where it stands (a draft, or on the home screen), Reload for its preview, and More. */
export function DevBar({ app, promoted, status, onReload, onMenu, menuOpen }: {
  app: DevApp;
  promoted: boolean;
  status: string | null;
  onReload: () => void;
  onMenu: (anchor: HTMLElement) => void;
  menuOpen: boolean;
}) {
  // Who made it, when an app did (alto.drafts).
  const [maker, setMaker] = useState<string>();
  useEffect(() => {
    let gone = false;
    setMaker(undefined);
    void makerName(app).then((name) => !gone && setMaker(name), () => {});
    return () => void (gone = true);
  }, [app.madeBy]);
  return (
    <>
      <AppIcon name={app.name} icon={devIcon(app.files)} appKey={app.id} />
      <Name key={app.id} app={app} />
      {/* Where the app stands, as the design system's Badge: a draft in its accent, as work under way; on the home
         screen neutral. It has no amber or green. */}
      <span className={devBadge} data-promoted={promoted ? "" : undefined}>{promoted ? "On home screen" : "Draft"}</span>
      {/* What the page last did (added to the home screen), else the app that made it, in the room left between the name and the tools. */}
      <span className={devStatus} role="status">
        {status ?? (maker && `Made by ${maker}`)}
      </span>
      <Tool icon="refresh" label="Reload" onClick={onReload} />
      <Tool icon="more-horizontal" label="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => onMenu(e.currentTarget)} />
    </>
  );
}

/**
 * The main header for an installed app: what it is, Reload for its preview, and More. Its name is its publisher's.
 * `onFiles`: the preview runs on a file, and All files goes back to the app's start page.
 */
export function AppBar({ app, status, onFiles, onReload, onMenu, menuOpen }: {
  app: Pick<InstalledApp, "name" | "icon" | "key">;
  status: string | null;
  onFiles?: () => void;
  onReload: () => void;
  onMenu: (anchor: HTMLElement) => void;
  menuOpen: boolean;
}) {
  return (
    <>
      <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
      <span className="dev-name focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:font-book [.dev_&]:overflow-hidden [.dev_&]:text-ellipsis [.dev_&]:whitespace-nowrap [.dev_&]:leading-[28px]" translate="no">{app.name}</span>
      <span className={devBadge} data-promoted="">Installed</span>
      <span className={devStatus} role="status">
        {status}
      </span>
      {onFiles && <Tool icon="grid-view" label="All files" onClick={onFiles} />}
      <Tool icon="refresh" label="Reload" onClick={onReload} />
      <Tool icon="more-horizontal" label="More" aria-haspopup="menu" aria-expanded={menuOpen} onClick={(e) => onMenu(e.currentTarget)} />
    </>
  );
}

/** The app's name. Click it to rename the app. */
function Name({ app }: { app: DevApp }) {
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button translate="no" type="button" className="dev-name focus-visible:[outline:2px_solid_var(--ring)] focus-visible:-outline-offset-2 [.dev_&]:min-w-0 [.dev_&]:h-7 [.dev_&]:py-0 [.dev_&]:px-2 [.dev_&]:rounded-sm [.dev_&]:font-book [.dev_&]:overflow-hidden [.dev_&]:text-ellipsis [.dev_&]:whitespace-nowrap [.dev_&:hover]:bg-accent" title="Rename" onClick={() => setEditing(true)}>
        {app.name}
      </button>
    );
  }
  return (
    <div className="dev-name-form [flex:0_1_240px] min-w-0 [&_input]:w-full [&_input]:h-7 [&_input]:py-0 [&_input]:px-2 [&_input]:rounded-sm [&_input]:font-book [&_input:focus-visible]:[outline:none] [&_input:focus-visible]:border-focus-line">
      <NameField aria-label="App name" name={app.name} onClose={() => setEditing(false)} onName={(name) => void updateDevApp(app.id, { name })} />
    </div>
  );
}
