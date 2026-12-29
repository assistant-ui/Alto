// What a row of the sidebar (nav-sidebar.tsx) has on the card that comes beside it under the pointer (alto-ui/kit/sidebar
// `preview`): a page of the shell's as it is, small; a file itself, live and only to see; an app as the page it opens on;
// and of a draft or a folder its icon, on the icon's own colors. A page was drawn before (shell/tabs/page-pictures.tsx); a file
// and an app are once their row is pointed at, over their icon, and stay while an edge of them shows. A tab's card has its pages and icons from here too (shell/tabs/tab-preview.tsx).
import { useEffect, useState, type ReactNode } from "react";
import { fileShown } from "../../files/opening/open-file";
import { HOME_ID, isStartId, pageIdAt, startId } from "../tabs/tab-ids";
import { LivePage, WIDGET_SCALE } from "../../files/browser/file-widgets";
import { AppIcon } from "../../components/app-icon";
import { TabPage } from "../tabs/live-tab";
import { PageStill } from "../tabs/page-pictures";
import type { AppSummary } from "../../apps/records/model";
import type { HomeFile } from "../../files/listing/entries";

/** How long the pointer stays on a file's row before the file runs: one passed by doesn't. */
const RUN_MS = 250;

/** Whether it has been in front for `ms`, since its edge came into sight. */
function useBeen(on: boolean, ms: number) {
  const [been, setBeen] = useState(false);
  useEffect(() => {
    if (!on || been) return;
    const timer = setTimeout(() => setBeen(true), ms);
    return () => clearTimeout(timer);
  }, [on, been, ms]);
  return been;
}

/** An icon in the middle. `colors`: a picture so large and soft behind it that only its colors are left. */
export function IconPicture({ colors, children }: { colors?: string; children: ReactNode }) {
  return (
    <div className="absolute inset-0 grid place-items-center overflow-hidden bg-muted text-ink-secondary [--icon:40px]">
      {colors && <img className="absolute inset-0 size-full object-cover scale-200 blur-2xl opacity-50" src={colors} alt="" draggable={false} />}
      <span className="relative grid">{children}</span>
    </div>
  );
}

/** With a fine edge over it, as a page may be as white as the card. */
const Edged = ({ children }: { children: ReactNode }) => (
  <div className="absolute inset-0 after:content-[''] after:absolute after:inset-0 after:rounded-[8px] after:[box-shadow:inset_0_0_0_1px_var(--tile-edge)]">{children}</div>
);

/** The shell's page at `at`. `colors`: its icon's (IconPicture). `after`: how long the pointer stays before it is drawn. */
export function PagePicture({ at, icon, colors, after = 0, on }: { at: string; icon: ReactNode; colors?: string; after?: number; on: boolean }) {
  const been = useBeen(on, after);
  const id = pageIdAt(at);
  // The one the person is on is as it was when its row was first pointed at.
  const [front] = useState(() => (location.pathname === at && !isStartId(at.slice("/apps/".length)) ? (document.querySelector<HTMLElement>(".shell > main > :not(.app-host)") ?? undefined) : undefined));
  const still = <IconPicture colors={colors}>{icon}</IconPicture>;
  if (!been) return still;
  return <Edged>{id === HOME_ID ? <TabPage id={id} icon={<span className="[--icon:40px]">{icon}</span>} front={front} still /> : <PageStill at={at} icon={still} front={front} />}</Edged>;
}

/**
 * An app, as the page its row opens (nav-sidebar.tsx openOf): a file-based one's start page, its own or the shell's, and
 * any other's file, `file`. One with no file yet has its icon.
 */
export function AppPicture({ app, file, on }: { app: AppSummary; file?: HomeFile; on: boolean }) {
  const been = useBeen(on, RUN_MS);
  const icon = <AppIcon name={app.name} icon={app.icon} appKey={app.key} />;
  if (app.extension && !app.startPage) return <PagePicture at={`/apps/${startId(app.id)}`} icon={icon} colors={app.icon} after={RUN_MS} on={on} />;
  const shows = app.extension ? { of: app.id, show: async () => ({ appId: app.id }) } : file && { of: file.key, show: () => fileShown(file) };
  return (
    <Edged>
      <IconPicture colors={app.icon}>{icon}</IconPicture>
      {been && shows && <LivePage {...shows} scale={WIDGET_SCALE.small} className={rowPage} />}
    </Edged>
  );
}

export function FilePicture({ file, on }: { file: HomeFile; on: boolean }) {
  const been = useBeen(on, RUN_MS);
  return (
    <Edged>
      <IconPicture>
        <AppIcon name={file.app.name} icon={file.app.icon} appKey={file.app.key} />
      </IconPicture>
      {been && <LiveFile file={file} scale={WIDGET_SCALE.small} />}
    </Edged>
  );
}

/** Where a live page is on a row's card: over all of it. */
const rowPage = "absolute inset-0 [transition:opacity_300ms_ease]";

/** The file in its own app, live and only to see, over its icon once it is drawn, at `scale` of its own size. One that can't be shown leaves the icon. */
export const LiveFile = ({ file, scale }: { file: HomeFile; scale: number }) => <LivePage of={file.key} show={() => fileShown(file)} scale={scale} className={rowPage} />;
