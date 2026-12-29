// What an app's menu has, wherever Alto lists apps outside Home: in the sidebar (nav-sidebar.tsx), in Apps
// (pages/apps.tsx), and in Explore (explore-menu.tsx). Open, Pin, Hide from Home, App info, and Download and Fork for an app with a build to save,
// and Remove, which asks first. App info opens over the page.
import { lazy, useState, type ReactNode } from "react";
import { getApp } from "../records/store";
import type { AppSummary } from "../records/model";
import { newOf } from "../../files/create";
import { forkRefusal } from "../fork/fork";
import type { OpenAt } from "../../lib/opening";
import { appPin, setPinned, usePinned } from "../../lib/pinned";
import { useFiles } from "../../files/listing/use-files";
import { AppFileItems } from "../../components/app-file-items";
import { LazyPart } from "../../components/error-boundary";
import { MenuItem, MenuSeparator } from "../../components/menu";
import { useAddMenu } from "../new-app";
import { useHomeItem } from "../../components/home-item";
import { PinItem } from "../../components/pin-button";
import { downloadApp } from "../install/bundle-file";
import { openHomeFile } from "../../files/opening/open-file";
import { removeAppsConfirm } from "../../files/livefile/remove";
import { removeSaid } from "../../lib/remove-app";
import { ConfirmDialog } from "../../components/home-sheets";
import { type Question } from "../../components/file-name";

const AppInfo = lazy(() => import("../../components/app-info").then((m) => ({ default: m.AppInfo })));

/** Finds or makes what to open, and answers its tab: none, and nothing opens. */
export type Opens = () => Promise<string | OpenAt | undefined>;
interface Acts {
  /** The app, as the list opens it. */
  openApp: (app: AppSummary) => void;
  /** One of its files, or a new one, from App info. */
  open?: (what: Opens) => void;
  /** Shows its App info where the list has a place for it, and not over the page. */
  showInfo?: (app: AppSummary) => void;
  fail: (e: unknown) => void;
}

/** `items`: an app's, for a Menu. `info`: its App info, or Remove's question, while that is open, to draw beside the list. `apps`: the ones listed, as they are now. */
export function useAppActs(apps: readonly AppSummary[], acts: Acts): { items: (app: AppSummary) => ReactNode; info: ReactNode } {
  const pins = usePinned();
  const add = useAddMenu();
  const homeItem = useHomeItem();
  const [infoOf, setInfo] = useState<string>();
  const info = apps.find((a) => a.id === infoOf);
  const fork = (app: AppSummary) => void add.fork(app).catch(acts.fail);
  const [ask, setAsk] = useState<Question & { run: () => void }>();
  const remove = async (app: AppSummary) => {
    const { local, ...words } = await removeAppsConfirm([app]);
    setAsk({ ...words, run: () => void removeSaid([{ id: app.id, local: local[0]!, install: app.install }]) });
  };
  return {
    items: (app) => {
      const pin = appPin(app.id);
      return (
        <>
          <MenuItem icon="arrow-up-right-01" onClick={() => acts.openApp(app)}>
            Open
          </MenuItem>
          <PinItem pinned={pins.includes(pin)} onChange={(on) => setPinned(pin, on)} />
          {homeItem(app)}
          <MenuSeparator />
          <MenuItem icon="information-circle" onClick={() => (acts.showInfo ? acts.showInfo(app) : setInfo(app.id))}>
            App info
          </MenuItem>
          <AppFileItems app={app} onDownload={() => void downloadApp(app.id).catch(acts.fail)} onFork={() => fork(app)} />
          <MenuSeparator />
          <MenuItem icon="delete-02" danger onClick={() => void remove(app).catch(acts.fail)}>
            Remove
          </MenuItem>
        </>
      );
    },
    info: (
      <>
        {info && <Info app={info} acts={acts} onClose={() => setInfo(undefined)} onFork={forkRefusal(info) ? undefined : () => fork(info)} />}
        {ask && <ConfirmDialog title={ask.title} text={ask.text} names={ask.names} action={ask.action} onClose={() => setAsk(undefined)} onConfirm={() => (ask.run(), setAsk(undefined))} />}
      </>
    ),
  };
}

function Info({ app, acts, onClose, onFork }: { app: AppSummary; acts: Acts; onClose: () => void; onFork?: () => void }) {
  const tree = useFiles();
  return (
    <LazyPart name="app-info" title="App info" onFail={onClose}>
      <AppInfo
        app={app}
        onClose={onClose}
        onOpen={() => (onClose(), acts.openApp(app))}
        onFork={onFork && (() => (onClose(), onFork()))}
        files={{
          tree,
          onOpen: (f) => (onClose(), acts.open?.(() => openHomeFile(f))),
          onNew: () => {
            onClose();
            acts.open?.(async () => {
              const now = await getApp(app.id);
              return (now && (await newOf(now))) ?? undefined;
            });
          },
        }}
      />
    </LazyPart>
  );
}
