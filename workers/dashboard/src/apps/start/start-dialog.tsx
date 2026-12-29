// New app (the header's plus): the dialog a new app starts from, after aiellie.apps' Apps (apps/apps/src/start.tsx).
// From scratch (Create app's name and icon), with the assistant (Chat), or as a copy of an app this device
// has (a fork, apps/fork/fork.ts). The other ways in, a URL, an app file and agents, are a row under them.
import { useEffect, useState } from "react";
import { listApps } from "../records/store";
import { Name } from "../../components/file-name";
import type { AppSummary } from "../records/model";
import { mine } from "../../lib/brought";
import { forkRefusal } from "../fork/fork";
import { AppIcon } from "../../components/app-icon";
import { IconButton } from "../../components/button";
import { Dialog } from "../../components/dialog";
import { Icon, type IconName } from "../../components/icon";
import { newApp, newAppCard, newAppCards, newAppClose, newAppHead, newAppProblem, newAppScroll } from "../../components/looks";

export default function StartDialog({ onClose, onScratch, onAssistant, onCopy, more }: {
  onClose: () => void;
  onScratch: () => void;
  onAssistant: () => void;
  /** Forks the app, after its confirm: whether it was (false: cancelled). What went wrong is shown under the cards. */
  onCopy: (app: AppSummary) => Promise<boolean>;
  more: { icon: IconName; label: string; onClick: () => void }[];
}) {
  const [apps, setApps] = useState<AppSummary[]>();
  const [copying, setCopying] = useState<string>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let stale = false;
    void listApps().then((all) => stale || setApps(mine(all).filter((a) => !forkRefusal(a)).sort((a, b) => a.name.localeCompare(b.name))));
    return () => void (stale = true);
  }, []);
  /** Closes the dialog, then takes the way chosen. */
  const go = (way: () => void) => () => {
    onClose();
    way();
  };

  return (
    <Dialog className={newApp} dismissOnBackdrop onClose={onClose} aria-labelledby="new-app-title">
      <div className={newAppScroll}>
        <IconButton icon="cancel-01" label="Close" className={newAppClose} onClick={onClose} />
        <header className={newAppHead}>
          <Icon name="add-01" />
          <h2 id="new-app-title">New app</h2>
        </header>
        <div className="new-app-tiles grid grid-cols-[repeat(2,1fr)] gap-4 [&>button]:grid [&>button]:justify-items-center [&>button]:content-center [&>button]:gap-2 [&>button]:h-[102.4px] [&>button]:pt-2 [&>button]:rounded-[10px] [&>button]:bg-(color:--start-tile) [&>button]:text-inherit [&>button]:[transition:background-color_80ms_ease-out] [&_svg]:w-5 [&&.new-app-tiles]:[&_svg]:h-5 [&>button:is(:hover,_:focus-visible)]:bg-(color:--start-tile-2) [&&.new-app-tiles]:[&>button:active]:bg-(color:--start-tile-3) @max-[640px]:gap-2 @max-[430px]:grid-cols-[1fr] @max-[430px]:[&>button]:grid-flow-col @max-[430px]:[&>button]:[justify-content:start] @max-[430px]:[&>button]:gap-3 [&&.new-app-tiles.new-app-tiles]:@max-[430px]:[&>button]:h-13 @max-[430px]:[&>button]:py-0 @max-[430px]:[&>button]:px-4">
          <button type="button" onClick={go(onScratch)}>
            <Icon name="pencil-edit-02" />
            Start from scratch
          </button>
          <button type="button" onClick={go(onAssistant)}>
            <Icon name="sparkles" />
            Make it with the assistant
          </button>
        </div>
        {/* The other ways in, small under the tiles. */}
        <div className="new-app-more [&>button:is(:hover,_:focus-visible)]:bg-(color:--start-tile-2) [&&.new-app-more]:[&>button:active]:bg-(color:--start-tile-3) flex flex-wrap gap-2 mt-3 [&>button]:flex [&>button]:items-center [&>button]:gap-1.5 [&>button]:h-8 [&>button]:py-0 [&>button]:px-3 [&>button]:rounded-[999px] [&>button]:bg-(color:--start-tile) [&>button]:text-inherit [&>button]:text-[length:13px] [&>button]:[transition:background-color_80ms_ease-out] [&_svg]:w-3.5 [&&.new-app-more]:[&_svg]:h-3.5">
          {more.map((m) => (
            <button key={m.label} type="button" onClick={go(m.onClick)}>
              <Icon name={m.icon} />
              {m.label}
            </button>
          ))}
        </div>
        {!!apps?.length && (
          <>
            <h3 className="new-app-lead flex items-center gap-2 m-0 text-[length:14px] [font-weight:inherit] leading-[20px] [&_svg]:w-4 [&_svg]:h-4 sticky z-1 top-0 h-13 mt-4 bg-(color:--start-ground)">
              <Icon name="git-fork" />
              Start with a copy of an app
            </h3>
            {problem && (
              <p className={newAppProblem} role="alert">
                {problem}
              </p>
            )}
            <ul className={newAppCards}>
              {apps.map((app) => (
                <li key={app.id}>
                  <button
                    type="button"
                    disabled={!!copying}
                    aria-busy={copying === app.id || undefined}
                    onClick={() => {
                      setCopying(app.id);
                      setProblem(undefined);
                      onCopy(app).then((made) => (made ? onClose() : setCopying(undefined)), (e: unknown) => {
                        setCopying(undefined);
                        setProblem(e instanceof Error ? e.message : String(e));
                      });
                    }}
                  >
                    <span className={newAppCard} aria-hidden>
                      <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
                    </span>
                    <Name>{app.name}</Name>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </Dialog>
  );
}
