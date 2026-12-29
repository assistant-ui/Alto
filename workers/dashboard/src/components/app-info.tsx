// App info: an app's dialog, after aiellie.apps' Apps (apps/apps/src/files.tsx and info.tsx), in the dialog New app
// has here (start-dialog.tsx). At its head the app: its icon, its name, who it is by, Download and Open. Under it one
// page, each part under its heading: what the app is in its own words; everything that can be done with this app, on
// a card lit by its own icon; its files, for an app the person keeps files in; its sandbox, the app itself to try
// where it can run in one, and its code; and what is known of it, a fact a line. Then, where the app has them: what it
// may use, where its builds come from, and what it offers agents.
import { createContext, lazy, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FileName, extOf, Name, Marked } from "./file-name";
import { LazyPart } from "./error-boundary";
import { AppIcon } from "./app-icon";
import { Button, IconButton, ghostButton } from "./button";
import { RowChoice } from "./choice-field";
import { VerifiedMark } from "./verified";
import { SettingsRow, SettingsSection } from "alto-ui/kit/settings";
import { copyText } from "alto-ui/clipboard";
import { panelFoot, panelRows } from "../shell/panels/page-panels";
import { Icon } from "./icon";
import { Dialog } from "./dialog";
import { Menu, MenuItem } from "./menu";
import { HoverPreview } from "alto-ui/hover-preview";
import { Tabs } from "./tabs";
import { PageSkeleton, Skeleton, SkeletonReveal } from "./skeleton-reveal";
import { ago } from "alto-ui/ago";
import { bundleless, movedFromOf, sourceLabel, type AppSummary, type InstalledApp } from "../apps/records/model";
import { getApp, setPinned } from "../apps/records/store";
import { publisherLabel } from "../lib/publisher";
import { pinnableKey, pinOf } from "../apps/install/app-source";
import { parseDid } from "../../../../packages/app-bundle/src/swbn/identity";
import { stillComing, unlisted, type FileTree } from "../files/listing/tree";
import { hostsThat } from "../files/listing/use-files";
import { setOpenWeb } from "../files/sharing/open-web";
import { setStorage } from "../lib/storage";
import { gb } from "../../../cloud/files/storage/blobs";
import { launch } from "../runtime/sandbox/sandbox";
import { frameAllowFor, grantsOf } from "../runtime/permissions/permissions";
import { sandboxed, sandboxFile } from "../files/picker/picker";
import { builtListing } from "../apps/bundles/contents";
import { runsOn } from "../lib/origins";
import { holdsBack as deviceHold, onOldKey, type Hold } from "../lib/device-moves";
import { appsElsewhere, holdsBack } from "../lib/did-moves";
import { releaseLabel } from "../../../../packages/app-bundle/src/swbn/release";
import { GrantList, useGrants } from "../runtime/permissions/grant-list";
import { backendApp } from "../runtime/backend/app";
import { mcpListing } from "../runtime/live-workers/mcp";
import type { McpListing } from "../../../../packages/app-bundle/src/swbn/mcp-listing";
import type { UpdateMode } from "../../../../packages/app-bundle/src/swbn/updates";
import { heritageLine, type FramePermission } from "../../../../packages/app-bundle/src/swbn/manifest";
import {
  aheadOfFeed,
  channelOptions,
  checkForUpdate,
  currentChannel,
  feedUrl,
  installUpdate,
  setChannel,
  setUpdateMode,
  followedAddress,
  takesUpdates,
  updateMode,
  updateStatus,
} from "../apps/updates/updates";
import { appInfo, appInfoMore, newApp, newAppCard, newAppCards, newAppClose, newAppScroll, plainButtons, previewPanel } from "./looks";
import { sandboxOrigin } from "../runtime/sandbox/origin";
import { appManifest, servesMcp } from "../apps/bundles/manifest";
import { moveStatus, type DidMove } from "../apps/updates/identities";
import { downloadApp } from "../apps/install/bundle-file";
import { fileLocation, hostInSentence } from "../files/location";
import type { HomeFile } from "../files/listing/entries";

/** The page of what is known of an app: each part under its heading. */
const aboutPage = "about grid grid-cols-[minmax(0,1fr)] gap-7 pt-1 px-1 pb-2 [&_p]:m-0 [&>section]:grid [&>section]:grid-cols-[minmax(0,1fr)] [&&.about]:[&_h4]:flex [&_h4]:items-center [&&.about]:[&_h4]:m-0 [&_h4]:pb-2.5 [&_h4]:[box-shadow:inset_0_-1px_var(--start-tile-2)] [&_h4]:text-[length:15px] [&_h4]:font-medium [&_h4]:leading-[20px] [&.about]:[&_h4>span]:ml-2 [&_h4>span]:text-ink-subtle [&_h4>span]:font-normal [&.about]:[&_h4>:is(small,_.about-pick)]:ml-auto [&_h4>:is(small,_.about-pick)]:text-[length:13px] [&_h4>:is(small,_.about-pick)]:font-normal [&_h4>button:not(.about-pick)]:grid [&_h4>button:not(.about-pick)]:place-items-center [&_h4>button:not(.about-pick)]:w-7 [&_h4>button:not(.about-pick)]:h-7 [&.about]:[&_h4>button:not(.about-pick)]:-my-1 [&.about]:[&_h4>button:not(.about-pick)]:-mr-1 [&.about]:[&_h4>button:not(.about-pick)]:ml-auto [&_h4>button:not(.about-pick)]:rounded-[50%] [&_h4>button:not(.about-pick)]:text-muted-foreground [&_h4>button:not(.about-pick)]:[transition:background-color_80ms_ease-out] [&_h4>button:not(.about-pick):is(:hover,_:focus-visible)]:bg-(color:--start-tile) motion-safe:[&_h4>button:not(.about-pick)[aria-busy='true']_svg]:[animation:update-check_900ms_linear_infinite] [&&.about.about]:[&_ul]:m-0 [&&.about]:[&_ul]:p-0 [&_ul]:list-none [&&.about]:[&_code]:[font:12.5px/18px_var(--font-mono)]";

/** The parts are in a panel beside the app's start page, a tab each: what is known is the kit's rows there, and a part doesn't say the name its tab has. */
const InPanel = createContext(false);

/** A panel's page, in the panel's own colors: a row's value is quiet. */
const panelPage = `${appInfo} ${plainButtons} ${panelRows} @container [&&_h4]:text-[length:14px] [&_.settings-section>h3]:font-medium [&_.settings-row>div:last-child]:text-kit-ink-2 [&_.settings-row>div:last-child:empty]:hidden [&_.settings-row:has(form)]:flex-wrap [&_.settings-row:has(form)>div:last-child]:w-full [&_.settings-row:has(form)>div:last-child]:max-w-none [--start-tile:var(--kit-hover)] [--start-tile-2:var(--kit-press)] [--start-tile-3:var(--kit-press)] [--start-card:var(--kit-hover)] [--start-card-edge:transparent] text-ui leading-ui`;

const aboutTag = "about-tag py-0 px-1.5 rounded-[999px] bg-(color:--start-tile) text-muted-foreground text-[length:12px] leading-[18px]";

const aboutLists = "about-lists grid grid-cols-[minmax(0,1fr)] gap-7 [&>section]:grid [&>section]:grid-cols-[minmax(0,1fr)]";

const aboutList = "about-list [&>li]:grid [&>li]:grid-cols-[minmax(0,1fr)] [&>li]:gap-0.5 [&>li]:py-2.5 [&>li]:px-0 [&>li]:text-[length:inherit] [&>li+li]:m-0 [&>li+li]:[box-shadow:inset_0_1px_var(--start-tile)] [&>li>span:first-child]:flex [&>li>span:first-child]:flex-wrap [&>li>span:first-child]:items-center [&>li>span:first-child]:gap-2";

const aboutFacts = "about-facts grid grid-cols-[148px_minmax(0,1fr)] items-center gap-[4px_16px] m-0 pt-2.5 [&_dt]:text-muted-foreground [&_dd]:flex [&_dd]:items-center [&_dd]:gap-1 [&_dd]:min-w-0 [&_dd]:min-h-7 [&_dd]:m-0 [&_dd]:select-text @max-[560px]:grid-cols-[minmax(0,1fr)] @max-[560px]:gap-0 @max-[560px]:[&_dd]:mb-1.5";

const aboutSandbox = "about-sandbox h-98 mt-2.5 overflow-hidden rounded-[12px] bg-background [box-shadow:0_0_0_1px_var(--start-tile-2)] [&[hidden]]:hidden [&>.reveal]:h-full [&_.reveal>*]:min-h-0 [&_iframe]:block [&_iframe]:w-full [&_iframe]:h-full [&_iframe]:border-none [&_iframe]:bg-transparent [&_iframe]:[color-scheme:light_dark] [&+small]:mt-2.5";

const aboutRow = "about-row flex items-center justify-between gap-4 pt-2.5 text-muted-foreground @max-[560px]:flex-wrap @max-[560px]:gap-2";

const aboutProblem = "about-problem mt-0 mx-1 mb-4 py-2.5 px-3 rounded-[12px] bg-danger-soft text-danger text-[length:13px] leading-[18px] [.about_&]:mt-2.5 [.about_&]:mx-0 [.about_&]:mb-0";

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** A file's line under its name: where it is stored, its size when known, and when it was last opened. */
function fileMeta(f: Pick<HomeFile, "host" | "role" | "liveFile" | "workspace" | "size" | "at">): string {
  return [fileLocation(f), f.size !== undefined && formatSize(f.size), f.at !== undefined && ago(f.at)].filter(Boolean).join(" · ");
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** The app's files on this device and every host, newest first: what Home's file list was, per app. */
interface AppFilesProps {
  /** The files so far (use-files.ts): undefined until any are read. The hosts in its `states` aren't all in it. */
  tree: FileTree | Error | undefined;
  onOpen: (f: HomeFile) => void;
  onNew: () => void;
}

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
            <h2 id={title} translate="no">{app.name}</h2>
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
              {app.icon && <img className="about-glow absolute -z-1 -inset-y-[40%] -inset-x-[10%] w-[120%] h-[180%] object-cover [filter:blur(56px)_saturate(1.5)] opacity-50 pointer-events-none" src={app.icon} alt="" aria-hidden draggable={false} />}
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
          {installed?.serves && <Tools app={app} full={installed.full} files={own} />}
          <p className="about-note text-ink-subtle text-[length:12.5px] leading-[18px] text-pretty">
            <Name>{app.name}</Name> runs in its own sandbox, apart from the other apps and from Alto, and asks the first time it needs something of Alto.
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
      <Tools app={app} full={app} files={own} />
    </PanelPage>
  );
}

function PanelPage({ children }: { children: ReactNode }) {
  return (
    <InPanel value={true}>
      <div className={panelPage}>
        <div className={`${aboutPage} [&&.about]:px-0 [&&.about]:gap-4`}>{children}</div>
      </div>
    </InPanel>
  );
}

/** A choice of a few, in a row: what is chosen, and a menu of the others under it. */
function Pick<T extends string>({ label, value, choices, disabled, onPick }: { label: string; value: T; choices: { value: T; label: string }[]; disabled?: boolean; onPick: (value: T) => void }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const now = choices.find((c) => c.value === value)?.label ?? value;
  const rows = choices.map((c) => (
    <MenuItem key={c.value} checked={c.value === value} onClick={() => c.value !== value && onPick(c.value)}>
      {c.label}
    </MenuItem>
  ));
  if (useContext(InPanel)) return <RowChoice label={label} text={now} disabled={disabled}>{rows}</RowChoice>;
  return (
    <>
      <button ref={trigger} type="button" className="about-pick [.about_&]:inline-flex [.about_&]:items-center [.about_&]:gap-1.5 [.about_&]:max-w-full [.about_&]:h-7 [.about_&]:py-0 [.about_&]:pr-2 [.about_&]:pl-3 [.about_&]:rounded-[999px] [.about_&]:bg-(color:--start-tile) [.about_&]:[transition:background-color_80ms_ease-out] [.about_&>span]:overflow-hidden [.about_&>span]:text-ellipsis [.about_&>span]:whitespace-nowrap [.about_&>svg]:flex-none [.about_&>svg]:text-muted-foreground [.about_&:is(:hover,_:focus-visible,_[aria-expanded='true']):not(:disabled)]:bg-(color:--start-tile-2)" aria-haspopup="menu" aria-expanded={open} aria-label={`${label}: ${now}`} disabled={disabled} onClick={() => setOpen(!open)}>
        <span>{now}</span>
        <Icon name="arrow-down-01" size={14} />
      </button>
      {open && (
        <Menu label={label} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {rows}
        </Menu>
      )}
    </>
  );
}

/** One thing known of the app: its name at the left, what it is beside it. In a panel, `long` words are under the name, as `about` is, which is only there. */
function Fact({ label, long, about, children }: { label: string; long?: boolean; about?: ReactNode; children: ReactNode }) {
  if (useContext(InPanel)) return <SettingsRow label={label} about={long ? children : about}>{!long && children}</SettingsRow>;
  return (
    <>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </>
  );
}

/** Who the app is by, and whether Alto checked that, with why, as Pages' own App info says it. */
function Author({ app }: { app: AppSummary }) {
  const by = publisherLabel(app);
  const [answer, why] = by.check
    ? ["Yes", `Alto checked that this build is signed by a key ${by.who} lists.`]
    : by.verified
      ? ["In part", "Alto checked the keys this build is signed by, but not who is behind them."]
      : by.keysChanged
        ? ["No", "Its author's keys changed since this build was signed."]
        : by.who
          ? ["Not yet", "Alto checks its author's keys as the app opens."]
          : by.unsigned
            ? ["No", "It came without a signature, so Alto signed it on this device to run it here."]
            : app.remote
              ? ["No", "It is loaded from its website, which signs nothing."]
              : ["No", "It is signed with a key of its own, which says nothing of who made it."];
  return (
    <SettingsSection name="Author">
      <SettingsRow label="By">
        <span className="min-w-0 text-end wrap-anywhere">{by.who ? <Name>{by.who}</Name> : by.text}</span>
      </SettingsRow>
      <SettingsRow label="Verified" about={why}>
        {by.check && <VerifiedMark who={by.who!} />}
        {answer}
      </SettingsRow>
      <AppPin app={app} />
    </SettingsSection>
  );
}

/** `name`: over them in a panel; the dialog has its own heading. */
const Facts = ({ name, children }: { name?: string; children: ReactNode }) => (useContext(InPanel) ? <SettingsSection name={name}>{children}</SettingsSection> : <dl className={aboutFacts}>{children}</dl>);

/** An address too long for a row: in a panel, as much of it as fits, and a button that copies it. */
function Address({ children: text, origin }: { children: string; origin?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const code = <code title={text} data-origin={origin}>{text}</code>;
  if (!useContext(InPanel)) return code;
  return (
    <>
      {code}
      <IconButton size="md" icon={copied ? "tick-02" : "copy-01"} label={copied ? "Copied" : "Copy"} tip={copied ? "Copied" : "Copy"} className="flex-none -mr-1.5 [&&]:h-7 [&&]:rounded-full" onClick={() => void copyText(text).then(() => setCopied(true), () => {})} />
    </>
  );
}

// Files

/** What its owner can take back on a file here, each run on the file's LiveWorker: that it is open to the web, and its extra room. */
const UNDOES = {
  web: { on: () => "Open to the web", does: "Close to the web", failed: "Couldn't close it", run: (full: InstalledApp, id: string) => setOpenWeb(full, id, false) },
  // More room for its files: taking it back deletes nothing; the app can't add more until it is under 1 GB again.
  room: { on: (f: HomeFile) => `Room for ${gb(f.storage!)} of files`, does: "Take back extra room", failed: "Couldn't take it back", run: (full: InstalledApp, id: string) => setStorage(full, id, 0) },
};
type Undo = keyof typeof UNDOES;

/**
 * The files there are, each to open; at a card's corner, what its owner can take back. Only for an app the person
 * keeps files in (`keeps`): of any other, just what there is something to take back on, if anything.
 */
function Held({ app, files: all, tree, onOpen, keeps }: { app: AppSummary; files: HomeFile[]; keeps: boolean } & Pick<AppFilesProps, "tree" | "onOpen">) {
  const failed = tree instanceof Error ? tree.message : undefined;
  const listed = tree instanceof Error ? undefined : tree;
  const loading = hostsThat(listed, "loading").filter((host) => stillComing(listed!, host, app.bundleId));
  const missing = unlisted(listed, app.bundleId);
  const whole = listed && !loading.length && !missing;
  /** What was taken back here, a file's key and which: gone from its card at once. */
  const [undone, setUndone] = useState<string[]>([]);
  const [problem, setProblem] = useState<string>();
  const undo = async (file: HomeFile, which: Undo) => {
    setProblem(undefined);
    try {
      const full = await getApp(app.id);
      if (!full || !file.liveWorker) throw new Error("This app isn't on this device.");
      await UNDOES[which].run(full, file.liveWorker);
      setUndone((was) => [...was, `${file.key} ${which}`]);
    } catch (e) {
      setProblem(`${UNDOES[which].failed}: ${message(e)}`);
    }
  };
  const takes = (f: HomeFile) =>
    (["web", "room"] as Undo[]).filter((which) => f.role === "owner" && (which === "web" ? f.openWeb : f.storage !== undefined) && !undone.includes(`${f.key} ${which}`));
  const files = keeps ? all : all.filter((f) => takes(f).length > 0);
  if (!keeps && !files.length && !problem) return null;
  return (
    <section>
      <h4>
        {/* No count while there may be more, or some couldn't be listed. */}
        Files {whole && <span>{files.length}</span>}
      </h4>
      {problem && (
        <p className={aboutProblem} role="alert">
          {problem}
        </p>
      )}
      {keeps && failed && <p className={aboutRow}>Couldn't list the files: {failed}</p>}
      {keeps && !failed && (!listed || loading.length > 0) && <p className={aboutRow} role="status">Loading files{loading.length > 0 && ` on ${new Intl.ListFormat("en").format(loading.map(hostInSentence))}`}…</p>}
      {keeps && missing && <p className={aboutRow}>{files.length ? "Some files aren't here: " : ""}{missing}</p>}
      {files.length === 0 ? (
        keeps && whole && <p className={aboutRow}>No files yet. New file starts one.</p>
      ) : (
        <ul className={newAppCards} aria-label={`${app.name} files`}>
          {files.map((f) => {
            const on = takes(f);
            return (
              <li key={f.key} data-host={f.host}>
                <button type="button" onClick={() => onOpen(f)}>
                  <span className={newAppCard} aria-hidden>
                    <AppIcon name={app.name} icon={app.icon} appKey={app.key} />
                  </span>
                  <FileName name={f.title} ext={extOf(f)} />
                  <small>{fileMeta(f)}</small>
                  {on.map((which) => (
                    <small key={which}>{UNDOES[which].on(f)}</small>
                  ))}
                </button>
                {on.length > 0 && <FileMore file={f} items={on.map((which) => ({ label: UNDOES[which].does, run: () => void undo(f, which) }))} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** At a file's card's corner: what else can be done with it. */
function FileMore({ file, items }: { file: HomeFile; items: { label: string; run: () => void }[] }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button ref={trigger} type="button" className={appInfoMore} aria-label={`More for ${file.title}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more-horizontal" />
      </button>
      {open && (
        <Menu label={file.title} anchor={trigger.current} align="end" onClose={() => setOpen(false)}>
          {items.map((item) => (
            <MenuItem key={item.label} onClick={item.run}>
              {item.label}
            </MenuItem>
          ))}
        </Menu>
      )}
    </>
  );
}

// Sandbox

type Side = "preview" | "code";
const SIDES: Record<Side, string> = { preview: "Preview", code: "Code" };

/** Developer's view of an app's code, loaded with Developer's page the first time it is asked for. */
const AppCode = lazy(() => import("../pages/dev-workspace").then((m) => ({ default: m.AppCode })));

/**
 * An app's sandbox, after aiellie.apps' Sandbox (apps/apps/src/sandbox.tsx): the app to try, and its code, a side
 * each. An app that can't run in one (sandboxed) has its code alone. Only the side that shows is there, once this
 * part of the page has come into sight: an app that runs out of sight would run for nothing.
 */
function Sandbox({ app }: { app: InstalledApp }) {
  const part = useRef<HTMLElement>(null);
  const seen = useSeen(part);
  // An app from a URL's server has no build here to read.
  const sides: Side[] = [...(sandboxed(app) ? ["preview" as const] : []), ...(app.remote ? [] : ["code" as const])];
  const [picked, setSide] = useState<Side>("preview");
  // The build whose files the code side has read: until then one skeleton stands for both Developer's page loading
  // and the files being read, so it shows once.
  const build = `${app.id}:${app.bundleHash ?? app.hash}`;
  const [read, setRead] = useState<string>();
  const side = sides.includes(picked) ? picked : sides[0];
  if (!side) return null;
  return (
    <section ref={part}>
      <h4>Sandbox</h4>
      {/* * An app's sandbox, after aiellie.apps' Sandbox tab: its sides, Preview and Code, then the one * that shows,
         the app in a frame or the tree of its files beside the one open, a page's shape in its place until it * is
         there; and under it a line that says what it is. */}
      <Tabs label="Sandbox" className="about-sides pt-3 [&_[role='tab']]:h-7.5 [&_[role='tab']]:py-0 [&_[role='tab']]:px-3.5" items={sides.map((value) => ({ value, label: SIDES[value] }))} value={side} onChange={setSide}>
        {side === "preview" ? (
          <Try app={app} seen={seen} />
        ) : (
          seen && (
            <>
              {/* Developer's view of an app's code (dev-workspace.tsx AppCode), to read; it comes the first time it is asked for. As Developer's page holds it (.dev), where its styles are. */}
              <div className={`${aboutSandbox} about-code [&&.about-code]:[&_.reveal-content]:flex`}>
                <div className="dev relative flex-1 min-w-0 min-h-0 flex text-ui leading-ui [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:h-auto [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:p-0 [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[border:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[background:none] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-inherit [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-family:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-[length:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-weight:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:[font-style:inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:leading-[inherit] [&_:where(.dev-file-open,_.dev-card-open,_.dev-name,_.dev-file-tab_button)]:text-left [&_:is(.dev-card,_.dev-file)>.icon-button]:absolute [&_:is(.dev-card,_.dev-file)>.icon-button]:top-1/2 [&_:is(.dev-card,_.dev-file)>.icon-button]:right-[3px] [&_:is(.dev-card,_.dev-file)>.icon-button]:[transform:translateY(-50%)] [&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-0 [&_:is(.dev-card,_.dev-file):is(:hover,_:focus-within)>.icon-button]:opacity-100 [&&_:is(.dev-card,_.dev-file)>.icon-button[aria-expanded='true']]:opacity-100 no-hover:[&_:is(.dev-card,_.dev-file)>.icon-button]:opacity-100 [&_.panel-header-title>.icon-tile]:[--icon:20px] [&_.panel-header-title>.icon-tile]:my-0 [&_.panel-header-title>.icon-tile]:mx-1 [&_.panel-header-title>.icon-tile]:rounded-sm [.about-code>&]:h-full [&>*]:flex-1 [&>*]:min-w-0">
                  <SkeletonReveal loading={read !== build} skeleton={<PageSkeleton />}>
                    <LazyPart name="app-code" title="The code" onFail={() => setRead(build)}>
                      <AppCode app={app} onRead={() => setRead(build)} />
                    </LazyPart>
                  </SkeletonReveal>
                </div>
              </div>
              <small>The files of the build <Name>{app.name}</Name> runs, as its publisher built them.</small>
            </>
          )
        )}
      </Tabs>
    </section>
  );
}

/**
 * The app, running on a file of its own that is nobody's: on this device only and in none of the person's lists
 * (launch never looks it up, so it moves to no host), so what is done there stays there.
 */
function Try({ app, seen }: { app: InstalledApp; seen: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  const [problem, setProblem] = useState<string>();
  const build = app.bundleHash ?? app.hash;
  useEffect(() => {
    const iframe = frame.current;
    if (!seen || !iframe) return;
    setLoaded(false);
    setProblem(undefined);
    let gone = false;
    let stop: (() => void) | undefined;
    // The frame permissions Home gives it (AppView): its declared ones, and the grants it holds.
    void grantsOf(app.bundleId).then((grants) => {
      if (gone) return;
      iframe.allow = frameAllowFor(app.permissions, grants, app.apis);
      stop = launch(
        iframe,
        app,
        { onError: setProblem, onAppLoaded: () => setLoaded(true), onHide: () => setLoaded(false) },
        { liveFile: sandboxFile(app) },
      );
    });
    return () => {
      gone = true;
      stop?.();
    };
    // The build it runs: an update starts it over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, app.id, build]);
  return (
    <>
      {problem && (
        <p className={aboutProblem} role="alert">
          {problem}
        </p>
      )}
      <div className={aboutSandbox} hidden={!!problem}>
        <SkeletonReveal loading={!loaded} skeleton={<PageSkeleton />}>
          {/* The app's page never learns this page's address from its referrer (AUI-856). */}
          <iframe ref={frame} referrerPolicy="no-referrer" title={`${app.name}, in a sandbox`} />
        </SkeletonReveal>
      </div>
      <small>A copy of <Name>{app.name}</Name> to try. What you do in it stays on this device, in none of your files.</small>
    </>
  );
}

// Info

const when = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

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
 * Where the app's move to another DID stands (src/lib/did-moves.ts): the host's word, which it reads again from both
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
      const full = (m?.state === "committed" || app.moving) && (await getApp(app.id));
      if (!full) return;
      const held = holdsBack(full, await appsElsewhere());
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

/** An app on a key from before Dec 19, 2026: that it moves to a new one by itself, or why it can't now (src/lib/device-moves.ts). */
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
 * Whose builds the app takes (src/apps/install/app-source.ts): any key its DID lists, or, pinned, only the key that signed the
 * build here. Offered for a did:web or did:plc app once its origin verified it.
 */
function AppPin({ app }: { app: AppSummary }) {
  const pin = pinOf(app.source);
  const alone = useContext(InPanel);
  if (!pin && !pinnableKey(app)) return null;
  const did = parseDid(app.bundleId);
  const who = did?.method === "web" ? did.host : app.bundleId;
  const says = pin
    ? `Pinned to one key: only builds it signed are installed. If ${who} stops listing the key, the app stops opening.`
    : `Follows ${who}: builds signed by any key it lists are installed.`;
  const change = (
    <button
      type="button"
      className={ghostButton}
      onClick={() => void setPinned(app.id, !pin).then(() => (pin && takesUpdates(app) ? checkForUpdate(app.id) : undefined))}
    >
      <Marked names={[who]}>{pin ? `Follow ${who}` : "Pin to this key"}</Marked>
    </button>
  );
  if (alone) return <SettingsRow label="Signing key" about={says}>{change}</SettingsRow>;
  return (
    <div className={aboutRow} data-pinned={pin ? "" : undefined}>
      <span>{says}</span>
      {change}
    </div>
  );
}

// Permissions

/** What the app may use beyond its sandbox (src/runtime/permissions/permissions.ts), when it ever asked or its build declares any: what it asked for, each to turn off or ask again, then what it declares. In a panel it says so when there is none. */
function Permissions({ did, name, declared, network }: { did: string; name: string; declared?: FramePermission[]; network?: AppSummary["network"] }) {
  const alone = useContext(InPanel);
  const grants = useGrants().known[did];
  const reaches = network === "public" || !!network?.length;
  if (!grants && !declared?.length && !reaches) return alone ? <p className="text-kit-ink-2 text-pretty"><Name>{name}</Name> hasn't asked for anything. It asks the first time it needs something of Alto.</p> : null;
  return (
    <section>
      {!alone && <h4>Permissions</h4>}
      {grants && <GrantList did={did} appName={name} grants={grants} />}
      {(declared?.length || reaches) && (
        <ul className={aboutList} aria-label="Declared by the app">
          {declared?.map((p) => (
            <li key={p}>
              <span>{DECLARED[p].label}</span>
              <small>{DECLARED[p].detail}</small>
            </li>
          ))}
          {reaches && (
            <li>
              <span>{network === "public" ? "Any public website" : "Websites"}</span>
              <small>{networkDetail(network)}</small>
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

/** alto.network as App info says it: what the app's backend may reach in the cloud (workers/cloud/runtime/network/egress.ts). */
function networkDetail(network: "public" | string[]): string {
  return network === "public"
    ? "Declared by the app. Its backend can reach any public website over https, never a private network or Alto itself."
    : `Declared by the app. Its backend can reach ${network.join(", ")} over https.`;
}

/** alto.permissions as App info shows them: the app declares them, and the browser asks before the first use, after Alto's own prompt (ASKED_FRAME_PERMISSIONS: the clipboard and the local network). */
const DECLARED: Record<FramePermission, { label: string; detail: string }> = {
  "local-network": { label: "Local network", detail: "Declared by the app. Alto asks you as it first opens, then your browser asks before it first reaches a device on your network." },
  "clipboard-read": { label: "Clipboard", detail: "Declared by the app. Alto asks you when the app first needs it, then your browser asks before it first reads what you copied." },
};

// Updates

const MODES: { value: UpdateMode; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "ask", label: "Ask first" },
  { value: "off", label: "Off" },
];

/** Where the app's builds come from, for an app that names an update manifest: how they are installed, the channel, and how the last check went. In a panel the check and the update are at its foot (AppUpdatesPanel). */
function Updates({ app }: { app: AppSummary }) {
  const alone = useContext(InPanel);
  const [busy, setBusy] = useState(false);
  const u = app.updates;
  const status = updateStatus(app);
  const run = (fn: () => Promise<unknown>) => {
    setBusy(true);
    void fn().finally(() => setBusy(false));
  };
  return (
    <section>
      {!alone && (
        <h4>
          Updates
          {/* The button isn't disabled as it checks: that would take the focus and the pointer from it, and the preview with them. */}
          <HoverPreview
            label="Check for updates"
            pressShows
            className={`${previewPanel} [&_p]:mt-0.5 [&_p]:mx-0 [&_p]:mb-0 [&_p]:text-muted-foreground`}
            content={
              <div role="status">
                <strong>{busy ? "Checking" : "Check for updates"}</strong>
                {u?.lastCheck && <p>Last checked {when(u.lastCheck)}</p>}
                {!busy && <p>{u?.lastError ? "Check failed." : status ?? (u?.lastCheck ? "Up to date." : "Not checked yet.")}</p>}
              </div>
            }
          >
            <button type="button" aria-label="Check for updates" aria-busy={busy} aria-disabled={busy} onClick={() => busy || run(() => checkForUpdate(app.id, { manual: true }))}>
              <Icon name="refresh" />
            </button>
          </HoverPreview>
        </h4>
      )}
      <Facts>
        <Fact label="Install updates">
          <Pick label="Install updates" value={updateMode(app)} choices={MODES} onPick={(mode) => void setUpdateMode(app.id, mode)} />
        </Fact>
        <ChannelPicker app={app} run={run} busy={busy} />
        <Fact label="Feed">
          <Address>{feedUrl(app)!}</Address>
        </Fact>
        {alone && (
          <SettingsRow
            label={u?.lastError ? "Check failed" : u?.lastCheck ? (status ? "Checked" : "Up to date") : "Not checked yet"}
            about={
              <span role="status">
                {status && <span className={`block ${status === u?.lastError ? "text-danger" : ""}`}>{status}</span>}
                {u?.lastCheck && `Last checked ${when(u.lastCheck)}`}
              </span>
            }
          >
            {null}
          </SettingsRow>
        )}
        {alone && u?.updated && (
          <Fact long label={`Updated to ${releaseLabel(u.updated)}`}>
            {u.updated.from || u.updated.fromBuild !== undefined ? `From ${releaseLabel({ version: u.updated.from, build: u.updated.fromBuild })}, on ` : "On "}
            {when(u.updated.at)}
          </Fact>
        )}
      </Facts>
      {!alone && (status || u?.updated) && (
        <div className={aboutRow}>
          <span>
            {status && (
              <span className={status === u?.lastError ? "about-wrong text-danger" : undefined} role="status">
                {status}
              </span>
            )}
            {u?.updated && (
              <small>
                Updated to {releaseLabel(u.updated)}
                {u.updated.from || u.updated.fromBuild !== undefined ? ` from ${releaseLabel({ version: u.updated.from, build: u.updated.fromBuild })}` : ""} on{" "}
                {new Date(u.updated.at).toLocaleString()}.
              </small>
            )}
          </span>
          {u?.available && (
            <button type="button" className={ghostButton} disabled={busy} onClick={() => run(() => installUpdate(app.id))}>
              Update to {releaseLabel(u.available)}
            </button>
          )}
        </div>
      )}
    </section>
  );
}

const CUSTOM = "custom";

/**
 * The channel picker: the channels the manifest declares (stable is
 * alto.update), plus "Custom feed URL" for development. Every feed goes
 * through the same URL rules and install checks.
 */
function ChannelPicker({ app, run, busy }: { app: AppSummary; run: (fn: () => Promise<unknown>) => void; busy: boolean }) {
  const selected = currentChannel(app);
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState(app.updates?.customFeed ?? "");
  const showUrl = editing || selected === CUSTOM;
  const named = selected === CUSTOM ? "this feed" : selected[0].toUpperCase() + selected.slice(1);
  const alone = useContext(InPanel);
  const ahead = aheadOfFeed(app) && `You'll stay on ${releaseLabel(app)} until ${named} has a newer build.`;
  const choices = [...channelOptions(app).map((o) => ({ value: o.name, label: o.name[0].toUpperCase() + o.name.slice(1) })), { value: CUSTOM, label: "Custom feed URL" }];
  return (
    <>
      <Fact label="Channel" about={!editing && ahead}>
        <Pick
          label="Channel"
          value={editing ? CUSTOM : selected}
          choices={choices}
          disabled={busy}
          onPick={(value) => {
            setEditing(value === CUSTOM);
            if (value !== CUSTOM) run(() => setChannel(app.id, { channel: value }));
          }}
        />
      </Fact>
      {!editing && !alone && ahead && (
        <dd className="col-start-2 @max-[560px]:col-start-1 text-muted-foreground" role="status">
          {ahead}
        </dd>
      )}
      {showUrl && (
        <Fact label="Feed URL">
          {/* Another feed's address, and what takes it. */}
          <form
            className="about-feed flex flex-1 gap-2 min-w-0 [&_input]:flex-1 [&_input]:min-w-0 [&_input]:h-7 [&_input]:py-0 [&_input]:px-3 [&_input]:border-0 [&_input]:rounded-[10px] [&_input]:outline-none [&_input]:bg-(color:--start-tile) [&_input]:text-inherit [&_input]:[font-family:inherit] [&_input]:text-[length:inherit] [&_input]:[font-weight:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] pointer-coarse:[&_input]:text-[length:16px]"
            onSubmit={(e) => {
              e.preventDefault();
              setEditing(false);
              run(() => setChannel(app.id, { customFeed: url }));
            }}
          >
            <input type="url" aria-label="Feed URL" placeholder="https://example.com/app/updates.json" value={url} onChange={(e) => setUrl(e.target.value)} required />
            <button className={ghostButton} disabled={busy}>
              Use feed
            </button>
          </form>
        </Fact>
      )}
    </>
  );
}

// Tools

/** A JSON Schema's top-level shape in a line: its properties, `?` on the optional ones; `none` when it has none. */
function schemaLine(schema: unknown, none: string): string {
  const s = schema as { type?: unknown; properties?: Record<string, { type?: unknown }>; required?: string[] } | undefined;
  const props = Object.entries(s?.properties ?? {});
  if (!props.length) return s?.type && s.type !== "object" ? [s.type].flat().join(" | ") : none;
  const required = new Set(s?.required ?? []);
  return props.map(([k, v]) => `${k}${required.has(k) ? "" : "?"}${v?.type ? `: ${[v.type].flat().join(" | ")}` : ""}`).join(", ");
}

/** A schema, folded: its shape in a line, and the whole JSON Schema when opened. */
function SchemaFold({ label, schema, none }: { label: string; schema: unknown; none: string }) {
  return (
    // A schema: its shape in a line, and the whole of it once opened.
    <details className="about-schema mt-1 text-[length:13px] [&_summary]:flex [&_summary]:gap-2 [&_summary]:min-w-0 [&_summary]:text-muted-foreground [&_summary]:cursor-pointer [&_summary::marker]:content-[none] [&_summary::-webkit-details-marker]:hidden [&_summary_svg]:flex-none [&_summary_svg]:self-center [&_summary_svg]:[transition:transform_220ms_cubic-bezier(0.22,1,0.36,1)] [&:not([open])_summary_svg]:[transform:rotate(-90deg)] [&&.about-schema]:[&_summary>span]:flex-none [&_summary_code]:min-w-0 [&_summary_code]:overflow-hidden [&_summary_code]:text-ellipsis [&_summary_code]:whitespace-nowrap [&_pre]:max-h-80 [&_pre]:mt-1.5 [&_pre]:mx-0 [&_pre]:mb-0 [&_pre]:py-2 [&_pre]:px-2.5 [&_pre]:overflow-auto [&_pre]:rounded-[10px] [&_pre]:bg-(color:--start-tile) [&_pre]:text-[length:12px] [&_pre]:leading-[16px] [&_pre]:whitespace-pre-wrap [&_pre]:wrap-anywhere [&_pre]:select-text">
      <summary>
        <Icon name="arrow-down-01" size={14} />
        <span>{label}</span>
        <code>{schemaLine(schema, none)}</code>
      </summary>
      <pre translate="no">{JSON.stringify(schema, null, 2)}</pre>
    </details>
  );
}

type Listing = McpListing | { error: string };

/** The app as it is installed here, with its build, and whether it serves agents: alto.mcp is in the build's manifest, which App info's summary doesn't carry. */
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

/** Whether what `ref` holds has come into sight yet: once it has, it stays so. */
function useSeen(ref: React.RefObject<Element | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setSeen(true));
    io.observe(el);
    return () => io.disconnect();
  }, [ref, seen]);
  return seen;
}

/**
 * What the app offers agents (alto.mcp): each file's MCP server's tools, with their input schemas, and the events it
 * emits, with their payloads, once this part of the page comes into sight. A file of the app on a host answers
 * (tools/list, events/list): the server itself is the truth. Only with no such file, or when it can't answer, is the
 * build's own listing shown (alto.mcpListing), which starts nothing. Read-only: nothing is called.
 */
function Tools({ app, full, files }: { app: AppSummary; full: InstalledApp; files: HomeFile[] }) {
  const alone = useContext(InPanel);
  const part = useRef<HTMLDivElement>(null);
  const seen = useSeen(part);
  const live = files.filter((f) => f.liveWorker && !f.workspace);
  const [picked, pick] = useState<string>();
  const file = live.find((f) => f.key === picked) ?? live.find((f) => f.role === "owner") ?? live[0];
  const [listings, setListings] = useState<Record<string, Listing>>({});
  const listing = file && listings[file.key];
  useEffect(() => {
    if (!seen || !file?.liveWorker || listing) return;
    const id = file.liveWorker;
    const key = file.key;
    let gone = false;
    void mcpListing(backendApp(full), id).then(
      (out) => !gone && setListings((l) => ({ ...l, [key]: out })),
      (e: unknown) => !gone && setListings((l) => ({ ...l, [key]: { error: message(e) } })),
    );
    return () => {
      gone = true;
    };
  }, [seen, full, file?.key, file?.liveWorker, listing]);
  // The build's listing: undefined until read, null when it has none. Read only when no file answers.
  const failed = !!listing && "error" in listing;
  const wantBuilt = !file || failed;
  const [built, setBuilt] = useState<McpListing | null>();
  useEffect(() => setBuilt(undefined), [full]);
  useEffect(() => {
    if (!seen || !wantBuilt || built !== undefined) return;
    let gone = false;
    void builtListing(full).then(
      (l) => !gone && setBuilt(l),
      () => !gone && setBuilt(null),
    );
    return () => {
      gone = true;
    };
  }, [seen, full, wantBuilt, built]);
  const answered = listing && !("error" in listing) ? listing : undefined;
  const reading = file && !failed ? !answered : built === undefined;
  const lists = answered ?? built ?? undefined;
  /** Which file answers, at the end of the tools' heading: to choose, where more than one can. */
  const from = !answered ? null : live.length > 1 ? (
    <Pick label="From" value={file!.key} choices={live.map((f) => ({ value: f.key, label: f.title }))} onPick={pick} />
  ) : (
    <small>From <Name>{file!.title}</Name></small>
  );
  return (
    <div ref={part} className={aboutLists}>
      {failed && (
        <p className={aboutProblem} role="alert">
          Couldn't read <Name>{file!.title}</Name>'s tools: {listing.error}
          <Marked names={[app.name]}>{built && ` What ${app.name}'s build lists:`}</Marked>
        </p>
      )}
      {!file && built === null ? (
        <section>
          {!alone && <h4>Tools</h4>}
          <p className={aboutRow}>Each of <Name>{app.name}</Name>'s files serves tools and events to agents. Make a file to see them.</p>
        </section>
      ) : (
        <SkeletonReveal
          loading={reading}
          skeleton={
            // While the tools are read: the shape of a heading and its rows.
            <div className="about-wait grid gap-3">
              <Skeleton width={56} height={14} />
              <Skeleton width="60%" />
              <Skeleton width="80%" />
              <Skeleton width="45%" />
            </div>
          }
        >
          {lists && <ListingView listing={lists} from={from} />}
        </SkeletonReveal>
      )}
    </div>
  );
}

/** A server's tools and events, each with its words and its schemas folded. `from`: what stands at the end of the tools' heading. */
function ListingView({ listing, from }: { listing: McpListing; from: ReactNode }) {
  const alone = useContext(InPanel);
  return (
    <div className={aboutLists}>
      <section>
        <h4>
          {alone ? `${listing.tools.length} ${listing.tools.length === 1 ? "tool" : "tools"}` : <>Tools <span>{listing.tools.length}</span></>}
          {from}
        </h4>
        {listing.tools.length > 0 && (
          <ul className={aboutList} aria-label="Tools">
            {listing.tools.map((t) => (
              <li key={t.name}>
                <span>
                  <code>{t.name}</code>
                  {t.annotations?.readOnlyHint && <span className={aboutTag}>Read-only</span>}
                  {t.annotations?.destructiveHint && <span className={aboutTag}>Destructive</span>}
                </span>
                {t.description && <small>{t.description}</small>}
                <SchemaFold label="Input" schema={t.inputSchema ?? {}} none="No arguments" />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section>
        <h4>
          {alone ? `${listing.events.length} ${listing.events.length === 1 ? "event" : "events"}` : <>Events <span>{listing.events.length}</span></>}
        </h4>
        {listing.events.length > 0 && (
          <ul className={aboutList} aria-label="Events">
            {listing.events.map((e) => (
              <li key={e.name}>
                <span>
                  <code>{e.name}</code>
                </span>
                {e.description && <small>{e.description}</small>}
                <SchemaFold label="Payload" schema={e.payloadSchema ?? {}} none="Nothing" />
                {Object.keys((e.inputSchema as { properties?: object } | undefined)?.properties ?? {}).length > 0 && (
                  <SchemaFold label="Subscribe with" schema={e.inputSchema} none="No arguments" />
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
