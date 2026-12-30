// App info: an app's dialog, after aiellie.apps' Apps (apps/apps/src/files.tsx and info.tsx), in the dialog New app
// has here (start-dialog.tsx). At its head the app: its icon, its name, who it is by, Download and Open. Under it one
// page, each part under its heading: what the app is in its own words; everything that can be done with this app, on
// a card lit by its own icon; its files, for an app the person keeps files in; its sandbox, the app itself to try
// where it can run in one, and its code; and what is known of it, a fact a line. Then, where the app has them: what it
// may use, where its builds come from, and what it offers agents.
import { useContext, useEffect, useId, useState } from "react";
import { formatSize } from "alto-ui/files";
import { AppName } from "../../components/file-name";
import { AppGlow, AppIcon } from "../../components/app-icon";
import { Button, IconButton } from "../../components/button";
import { panelFoot } from "../../shell/panels/page-panels";
import { Icon } from "../../components/icon";
import { Dialog } from "../../components/dialog";
import { bundleless, movedFromOf, sourceLabel, type AppSummary, type InstalledApp } from "../records/model";
import { getApp } from "../records/store";
import { publisherLabel } from "../catalog/publisher";
import { runsOn } from "../../runtime/sandbox/origins";
import { holdsBack as deviceHold, onOldKey, type Hold } from "../moves/device-moves";
import { holdsBack } from "../moves/did-moves";
import { releaseLabel } from "../../../../../packages/app-bundle/src/swbn/release";
import { heritageLine } from "../../../../../packages/app-bundle/src/swbn/manifest";
import { followedAddress, takesUpdates } from "../updates/feed";
import { checkForUpdate } from "../updates/check";
import { installUpdate } from "../updates/now";
import { appInfo, newApp, newAppClose, newAppScroll } from "../../components/looks";
import { sandboxOrigin } from "../../runtime/sandbox/origin";
import { appManifest, servesMcp } from "../bundles/manifest";
import { moveStatus, type DidMove } from "../updates/identities";
import { downloadApp } from "../install/bundle-file";
import { aboutPage, InPanel, aboutProblem, PanelPage, Fact, Facts, Address, when } from "./parts";
import { type AppFilesProps, Held } from "./files";
import { Sandbox } from "./sandbox";
import { Author, AppPin } from "./author";
import { Permissions } from "./permissions";
import { Updates } from "./updates";
import { Tools } from "./tools";

/** `onOpen`: opens the app, as a press on its icon does. `onFork`: starts a fork of it, where it can be forked from here. `onPublish`: the same for publishing it. */
export function AppInfo({ app, onClose, onOpen, onFork, onPublish, files }: { app: AppSummary; onClose: () => void; onOpen: () => void; onFork?: () => void; onPublish?: () => void; files: AppFilesProps }) {
  const title = useId();
  const publisher = publisherLabel(app);
  const heritage = heritageLine(app.heritage ?? app.manifest?.heritage);
  const installed = useInstalled(app);
  const tree = files.tree instanceof Error ? undefined : files.tree;
  const own = (tree?.files ?? []).filter((f) => f.app.id === app.id);
  const latest = own[0];
  const update = app.updates?.available;
  const icon = <AppIcon name={app.name} icon={app.icon} appKey={app.key} />;
  /** Whether the person keeps files in it (alto.extension, as src/files/opening/open-app.ts opens it): the others are only opened. */
  const keeps = !!app.extension;
  /**
   * Everything that can be done with this app, the likeliest first, each in the app's own terms: what starts it (a new
   * file, or the app itself when it keeps none), the file to go on with, the update that waits, its app file, publishing
   * it, and a fork of it. Only what this app can do is there.
   */
  const does: [text: string, run: () => void][] = [
    keeps ? [`Start a new file in ${app.name}`, files.onNew] : [`Open ${app.name}`, onOpen],
    ...(keeps && latest ? [[`Go on with ${latest.title}`, () => files.onOpen(latest)] as [string, () => void]] : []),
    ...(update ? [[`Update ${app.name} to ${releaseLabel(update)}`, () => void installUpdate(app.id)] as [string, () => void]] : []),
    ...(app.remote ? [] : [[`Download ${app.name} as an app file`, () => void downloadApp(app.id)] as [string, () => void]]),
    ...(onPublish ? [[`Publish ${app.name} for anyone to get`, onPublish] as [string, () => void]] : []),
    ...(onFork ? [[`Fork ${app.name} into an app of your own`, onFork] as [string, () => void]] : []),
  ];
  return (
    // * New app (apps/start/start-dialog.tsx), as aiellie.apps' Apps draws it (apps/apps/src/start.css): 800 by 560,
    // gray like * glass, its tiles and cards a shade apart from it. A phone gets it as a sheet from the bottom, two
    // cards a row.
    <Dialog className={`${newApp} ${appInfo}`} dismissOnBackdrop onClose={onClose} aria-labelledby={title}>
      <div className={newAppScroll}>
        <IconButton icon="cancel-01" label="Close" className={newAppClose} onClick={onClose} />
        {/* The app: its icon, its name and who it is by; and the one main button. */}
        {/* * App info, as aiellie.apps' Apps draws an app's dialog (apps/apps/src/files.tsx, info.tsx, * app.css): New
           app's dialog above, with the app at its head, then one page of what is known of it. */}
        <header className="app-head [--icon:56px] flex items-center gap-3.5 pt-5.5 pr-11 pb-3.5 pl-0 [&>div]:flex-1 [&>div]:min-w-0 [&_h2]:m-0 [&_h2]:text-[length:20px] [&_h2]:font-medium [&_h2]:leading-[26px] [&&.app-head]:[&_p]:m-0 [&_p]:overflow-hidden [&_p]:text-muted-foreground [&_p]:text-ellipsis [&_p]:whitespace-nowrap">
          <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
          <div>
            <h2 id={title}><AppName name={app.name} did={app.bundleId} /></h2>
            <p>{publisher.text}</p>
            {/* A fork's credit comes from its own manifest, so never give it a check mark. */}
            {heritage && <p data-heritage>{heritage}</p>}
          </div>
          <button type="button" className="app-head-open [.app-head_&]:flex-none [.app-head_&]:h-8 [.app-head_&]:py-0 [.app-head_&]:px-3.5 [.app-head_&]:rounded-[999px] [.app-head_&]:bg-solid [.app-head_&]:text-background [.app-head_&]:whitespace-nowrap [.app-head_&]:[transition:opacity_80ms_ease-out] [&:is(:hover,_:focus-visible)]:opacity-88" onClick={onOpen}>
            Open
          </button>
        </header>
        {app.problem && (
          // What went wrong, as the kit's Notice says a problem: dark red words on the lightest red.
          <p className={aboutProblem} role="alert">
            {app.problem}
          </p>
        )}
        {/* * The app's page: what it is; a card lit by the app's own icon behind it, with everything that can be done
           with the * app on it, a row each; then each part under its own heading, the files first, and what is known
           of it a fact a * line, the name of each at the left. */}
        <div className={aboutPage}>
          <div className="about-start grid gap-3.5">
            {/* Its own words, where it has any beyond its name. */}
            {app.description && app.description !== app.name && <p className="about-says text-pretty">{app.description}</p>}
            {/* What can be done with it, on a card lit by the app's own icon behind it. */}
            <div className="about-hero [--icon:20px] relative isolate grid gap-2 py-7 px-[clamp(14px,12%,96px)] overflow-hidden rounded-[20px] bg-(color:--start-tile) [&>button]:flex [&>button]:items-center [&>button]:gap-2.5 [&>button]:min-h-11.5 [&>button]:py-2 [&>button]:pr-[9px] [&>button]:pl-3.5 [&>button]:rounded-[14px] [&>button]:bg-[color-mix(in_srgb,var(--bg)_70%,transparent)] [&>button]:text-start [&>button]:[transition:background-color_80ms_ease-out] [&>button:is(:hover,_:focus-visible)]:bg-background [&>button>span:not(.icon-tile)]:flex-1 [&>button>span:not(.icon-tile)]:min-w-0 [&>button>i]:grid [&>button>i]:flex-none [&>button>i]:place-items-center [&>button>i]:w-7 [&>button>i]:h-7 [&>button>i]:rounded-[50%] [&>button>i]:bg-(color:--start-tile-2) [&>button>i]:text-muted-foreground">
              <AppGlow app={app} className="about-glow absolute -z-1 -inset-y-[40%] -inset-x-[10%] w-[120%] h-[180%] object-cover [filter:blur(56px)_saturate(1.5)] pointer-events-none" />
              {does.map(([text, run]) => (
                <button key={text} type="button" onClick={run}>
                  {icon}
                  <span>{text}</span>
                  <i aria-hidden>
                    <Icon name="arrow-right-02" />
                  </i>
                </button>
              ))}
            </div>
          </div>
          <Held app={app} files={own} tree={files.tree} onOpen={files.onOpen} keeps={keeps} />
          {installed && <Sandbox app={installed.full} />}
          <About app={app} />
          <Permissions did={app.bundleId} name={app.name} declared={app.permissions} network={app.network} />
          {takesUpdates(app) && <Updates app={app} />}
          {installed?.serves && <Tools name={app.name} full={installed.full} files={own} />}
          <p className="about-note text-ink-subtle text-[length:12.5px] leading-[18px] text-pretty">
            {app.name} runs in its own sandbox, apart from the other apps and from Alto, and asks the first time it needs something of Alto.
            {publisher.unsigned && " It has no publisher signature: Alto signed it on this device so it can run there."}
          </p>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * App info in a panel beside the app's start page (apps/start/start-pane.tsx): what the app is. What the
 * page has itself, the files, New, Download and Fork, isn't here, nor Updates, Tools and Permissions, which are tabs of their
 * own (below); nor its sandbox and code, which a panel is too narrow for.
 */
export function AppInfoPanel({ app, tree, onOpen }: { app: InstalledApp } & Pick<AppFilesProps, "tree" | "onOpen">) {
  const heritage = heritageLine(app.heritage ?? app.manifest?.heritage);
  const description = appManifest(app).description;
  const own = (tree instanceof Error ? [] : (tree?.files ?? [])).filter((f) => f.app.id === app.id);
  return (
    <PanelPage>
      {app.problem && (
        <p className={aboutProblem} role="alert">
          {app.problem}
        </p>
      )}
      {description && description !== app.name && <p className="text-pretty">{description}</p>}
      {heritage && <p className="text-kit-ink-2" data-heritage>{heritage}</p>}
      <Held app={app} files={own} tree={tree} onOpen={onOpen} keeps={false} />
      <About app={app} />
      <Author app={app} />
    </PanelPage>
  );
}

/** What it may do, in a tab of its own. */
export function AppPermissionsPanel({ app }: { app: InstalledApp }) {
  return (
    <PanelPage>
      <Permissions did={app.bundleId} name={app.name} declared={app.permissions} network={app.network} />
    </PanelPage>
  );
}

/** Updates in a tab of its own, with what there is to do about them at its foot. */
export function AppUpdatesPanel({ app }: { app: InstalledApp }) {
  const [busy, setBusy] = useState(false);
  const available = app.updates?.available;
  const run = (fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <>
      <PanelPage>
        <Updates app={app} />
      </PanelPage>
      <footer className={panelFoot}>
        <Button outlined aria-busy={busy} aria-disabled={busy} onClick={() => run(() => checkForUpdate(app.id, { manual: true }))}>
          {busy ? "Checking" : "Check now"}
        </Button>
        {available && (
          <Button aria-disabled={busy} onClick={() => run(() => installUpdate(app.id))}>
            Update to {releaseLabel(available)}
          </Button>
        )}
      </footer>
    </>
  );
}

/** Tools in a tab of its own, for an app that serves agents (servesMcp in apps/bundles/manifest.ts). */
export function AppToolsPanel({ app, tree }: { app: InstalledApp } & Pick<AppFilesProps, "tree">) {
  const own = (tree instanceof Error ? [] : (tree?.files ?? [])).filter((f) => f.app.id === app.id);
  return (
    <PanelPage>
      <Tools name={app.name} full={app} files={own} />
    </PanelPage>
  );
}

// Info

// Stays here because moving it out grows the start-up chunk.
/** What is known of the app, a fact a line. */
function About({ app }: { app: AppSummary }) {
  const alone = useContext(InPanel);
  const origin = sandboxOrigin(runsOn(app));
  const source = sourceLabel(app);
  const address = followedAddress(app);
  const identity = app.remote ? "URL" : "DID";
  const facts = (
    <Facts name="Information">
      {(app.version || app.build !== undefined) && <Fact label="Version">{releaseLabel(app)}</Fact>}
      {!bundleless(app) && <Fact label="Size">{formatSize(app.size)}</Fact>}
      <Fact label="Added">
        <time dateTime={new Date(app.addedAt).toISOString()}>{when(app.addedAt)}</time>
      </Fact>
      {app.bundleUrl && <Fact long label="Served by">{new URL(app.bundleUrl).host}, loaded as needed and kept for offline use</Fact>}
      {address && (
        <Fact long label="Updates">
          Follows its address, and is the build served there: <code>{address}</code>
        </Fact>
      )}
      {source !== app.bundleId && <Fact label="Source">{source}</Fact>}
      <Fact label={source === app.bundleId ? `Source ${identity}` : identity}>
        <Address origin={origin}>{app.bundleId}</Address>
      </Fact>
      <AppMove app={app} />
    </Facts>
  );
  if (alone) return facts;
  return (
    <section>
      <h4>Information</h4>
      {facts}
      <AppPin app={app} />
    </section>
  );
}

/** A cancelled move stays in App info this long, for its publisher to see why. */
const CANCELLED_SHOWN_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Where the app's move to another DID stands (src/apps/moves/did-moves.ts): the host's word, which it reads again from both
 * documents as App info opens (for an app whose document says it moved), so its publisher sees a pending move, and
 * anyone a move they didn't expect.
 */
function AppMove({ app }: { app: AppSummary }) {
  const [move, setMove] = useState<DidMove>();
  const [held, setHeld] = useState<string>();
  useEffect(() => {
    let live = true;
    void moveStatus(app.bundleId).then(async (m) => {
      if (live) setMove(m);
      // Only for a move it follows: asking every host for its files takes a moment.
      const to = app.moving?.to ?? (m?.state === "committed" ? m.to : undefined);
      const full = to && (await getApp(app.id));
      if (!full) return;
      const held = await holdsBack(full, to);
      if (live) setHeld(held);
    });
    return () => {
      live = false;
    };
  }, [app.id, app.bundleId]);
  const to = (did: string) => <code>{did}</code>;
  if (onOldKey(app.bundleId) && !move && (!app.moving || app.moving.to.startsWith("did:key:"))) return <OldKey app={app} />;
  if (move?.state === "pending") {
    return (
      <Fact long label="Moving">
        <span>To {to(move.to)} on {when(move.at)}, if both apps' documents still point at each other then. Until then nothing changes.</span>
      </Fact>
    );
  }
  if (move?.state === "committed" || app.moving) {
    const target = app.moving?.to ?? move!.to;
    const status = app.moving?.error
      ? `Not yet: ${app.moving.error} Alto tries again later.`
      : held
        ? `Not yet: ${held}.`
        : "Alto switches it over once nobody is using it, with its data. You needn't close it.";
    return (
      <Fact long label="Moved">
        <span>To {to(target)}. {status}</span>
      </Fact>
    );
  }
  if (move?.state === "cancelled" && Date.now() - move.at < CANCELLED_SHOWN_MS) {
    return (
      <Fact long label="Move cancelled">
        <span>To {to(move.to)}, on {when(move.at)}: {move.why}.</span>
      </Fact>
    );
  }
  const from = movedFromOf(app);
  if (from.length) {
    return (
      <Fact long label="Moved from">
        {from.map((did, i) => (
          <code key={did}>{i ? `, ${did}` : did}</code>
        ))}
      </Fact>
    );
  }
  return null;
}

const OLD_KEY_HOLDS: Record<Hold, string> = {
  "no-key": "It can't move to a new key yet: its old one isn't in this browser, as the app was made somewhere else or this browser's data was cleared. It keeps working as it is.",
  cloud: "It can't move to a new key yet: it has files or permissions in the cloud, on a host or in your account. It keeps working as it is.",
  unknown: "Alto couldn't check whether it has anything in the cloud, so it hasn't moved to a new key. Alto checks again later, and the app keeps working.",
  busy: "Alto moves it to a new key, with its data, once its update is in.",
};

/** An app on a key from before Dec 19, 2026: that it moves to a new one by itself, or why it can't now (src/apps/moves/device-moves.ts). */
function OldKey({ app }: { app: AppSummary }) {
  const [hold, setHold] = useState<Hold | "none">();
  useEffect(() => {
    let live = true;
    void getApp(app.id)
      .then((full) => full && deviceHold(full))
      .then((h) => live && setHold(h ?? "none"), () => {});
    return () => {
      live = false;
    };
  }, [app.id, app.bundleId]);
  // Without its key here and with a feed, it is its publisher's to move.
  if (!hold || (hold === "no-key" && app.updateUrl)) return null;
  return (
    <Fact long label="New key">
      <span>
        {hold !== "none"
          ? OLD_KEY_HOLDS[hold]
          : app.moving?.error
            ? `Not moved yet: ${app.moving.error} Alto tries again later, and the app keeps working.`
            : "Alto moves it to a new key once nobody is using it, with its data. You needn't close it."}
      </span>
    </Fact>
  );
}

/**
 * The app as it is installed here, with its build, and whether it serves agents: alto.mcp is in the build's manifest, which App info's summary doesn't carry.
 * Its name is the installed build's; the summary's is a queued update's, while one waits.
 */
function useInstalled(app: AppSummary): { full: InstalledApp; serves: boolean } | undefined {
  const [found, setFound] = useState<{ full: InstalledApp; serves: boolean }>();
  useEffect(() => {
    let gone = false;
    void getApp(app.id).then(
      (a) => !gone && setFound(a && { full: a, serves: servesMcp(a) }),
      () => !gone && setFound(undefined),
    );
    return () => {
      gone = true;
    };
  }, [app.id, app.bundleHash, app.version, app.build]);
  return found;
}
