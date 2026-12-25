// Library (/library): everything of the person's, on Home or not, as Browse lists it and drawn as Browse draws it
// (components/Glyph.tsx): every location (this device, the Alto cloud, a computer of someone's), every folder, every app
// and every file, each told from the others by its picture. A location or a folder opens here, on what it holds
// (/library/at/<host>/<folder>). Under tabs with addresses of their own (/library/files): the apps by name; the folders and
// files at the top; the apps being made, the last edited first, each a draft until it is on Home; the assistant's skills; and for the App
// Store's members the repository's apps the store doesn't list yet. "library" is a reserved handle.
import { ago } from "alto-ui/ago";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { Button, ghostButton } from "../components/Button";
import { Dialog } from "../components/Dialog";
import { FileGlyph, FolderGlyph, HostGlyph } from "../components/Glyph";
import { Icon } from "../components/Icon";
import { useAddMenu } from "../components/NewApp";
import { SkillBody } from "../components/SkillBody";
import { Skeleton, SkeletonReveal } from "../components/SkeletonReveal";
import { Tabs } from "../components/Tabs";
import { alone, errorLine } from "../components/looks";
import { getHomeLayout, listApps, onAppsChanged, setHomeHidden, type AppSummary, type SavedHome } from "../lib/apps";
import { mine } from "../lib/brought";
import { awayEntry } from "../lib/catalog";
import { listDevApps, onDevAppsChanged, promotedApp, type DevAppSummary } from "../lib/dev-store";
import { SKILLS, type Skill } from "../lib/dev-skills";
import { DEVICE, fileLocation, hostLabel, openHomeFile, unlisted, type FileTree, type HomeFile, type HostFolder } from "../lib/files";
import { CLOUD } from "../lib/live-workers/model";
import { signedOutOf, signInAgain } from "../lib/live-workers/saved-hosts";
import { useRemovals } from "../lib/remove-app";
import { CHAT_ENTRY, slotKeys, standInKeys } from "../lib/public-apps";
import { listRepoApps, runRepoApp, type RepoApp } from "../lib/repo-apps";
import { say } from "../lib/say";
import { hostsThat, useFiles } from "../lib/use-files";
import { snippet, useOpenApp } from "../lib/use-open-app";

type Tab = "all" | "apps" | "files" | "drafts" | "skills" | "repository";
const TABS: { value: Tab; label: string }[] = [
  { value: "all", label: "All" },
  { value: "apps", label: "Apps" },
  { value: "files", label: "Files" },
  { value: "drafts", label: "Drafts" },
  { value: "skills", label: "Skills" },
  { value: "repository", label: "Repository" },
];

/** A location's address, or a folder's in it. */
const at = (host: string, folder = "") => `/library/at/${encodeURIComponent(host)}${folder ? `/${encodeURIComponent(folder)}` : ""}`;

export function Library() {
  const navigate = useNavigate();
  const { tab: named, host, folder } = useParams();
  // The repository's own apps are for the dev server.
  const tabs = TABS.filter((t) => (!CHAT_ENTRY || t.value !== "skills") && (import.meta.env.DEV || t.value !== "repository"));
  const tab = tabs.find((t) => t.value === named)?.value ?? "all";
  return (
    // A column down the middle, as Explore's is: the title, a line about it, the tabs, and rows in two columns.
    <div className="library @container flex-1 min-w-0 box-border w-full max-w-252 mx-auto pt-12 px-6 pb-24 text-body leading-body max-desk:pt-6 max-[360px]:px-4">
      <h1 className="m-0 text-title-lg leading-8 font-medium tracking-[-0.01em]">Library</h1>
      <p className="mt-1 mx-0 mb-0 text-muted-foreground text-pretty">Your apps, files and folders, wherever each is.</p>
      {host !== undefined ? (
        <Place host={host} folder={folder ?? ""} />
      ) : (
        <Tabs label="Library" className="mt-4 overflow-x-auto [scrollbar-width:none]" items={tabs} value={tab} onChange={(to) => navigate(to === "all" ? "/library" : `/library/${to}`, { replace: true })}>
          <div className="mt-8">
            {tab === "apps" ? <Apps /> : tab === "files" ? <Files top /> : tab === "drafts" ? <Drafts /> : tab === "skills" ? <Skills /> : tab === "repository" ? <Repository /> : <Everything />}
          </div>
        </Tabs>
      )}
    </div>
  );
}

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

/** Rows in two columns, or one where the page is narrow. */
const rowGrid = "grid grid-cols-2 gap-x-8 gap-y-1 @max-[640px]:grid-cols-1 m-0 p-0 list-none [&>li]:min-w-0";

const rowLook = "group/row w-full h-auto flex items-center gap-3 py-1.5 px-0 border-0 rounded-sm bg-transparent text-inherit text-start no-underline [--icon:40px] focus-visible:[outline:2px_solid_var(--fg)] focus-visible:outline-offset-2";

/** One thing: its picture (40px), its name over a line about it. The row opens it: the page at `to`, or what `onClick` does; with neither there is nothing to open yet. `end`: a button after it. */
function Row({ media, name, line, to, onClick, end }: { media: ReactNode; name: string; line: string; to?: string; onClick?: () => void; end?: ReactNode }) {
  const words = (
    <>
      {media}
      <span className="flex-1 min-w-0 flex flex-col [&>span]:truncate">
        <span className="text-body leading-body font-medium underline-offset-3 group-hover/row:underline group-disabled/row:no-underline">{name}</span>
        <span className="text-ui leading-ui font-normal text-muted-foreground">{line}</span>
      </span>
    </>
  );
  const row = to ? (
    <Link className={rowLook} to={to}>
      {words}
    </Link>
  ) : (
    <button type="button" className={rowLook} disabled={!onClick} onClick={onClick}>
      {words}
    </button>
  );
  return end ? (
    <div className="flex items-center gap-2 [&>:first-child]:flex-1 [&>:first-child]:min-w-0 [&>:first-child]:w-auto">
      {row}
      {end}
    </div>
  ) : (
    row
  );
}

/** Rows of one kind under its name, with how many there are, but while there may be more (`partly`). Nothing when there are none. */
function Kind({ name, children, count, partly }: { name: string; count: number; partly?: boolean; children: ReactNode }) {
  if (!count) return null;
  return (
    <section className="mt-8 first:mt-0" aria-label={name}>
      <h2 className="mt-0 mx-0 mb-2 text-body leading-body font-medium tracking-normal">
        {name} {!partly && <span className="font-normal text-muted-foreground tabular-nums">{count}</span>}
      </h2>
      <ul className={rowGrid}>{children}</ul>
    </section>
  );
}

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What a row of a location or a folder says: how much is in it only once all of its host's files are here, so one is never empty because an app hasn't answered. */
const holding = (tree: FileTree, host: string, what: string, n: number, one: string) => (tree.states.has(host) ? what : `${what} · ${count(n, one)}`);
const tidy = (tree: FileTree | Error | undefined) => (tree && !(tree instanceof Error) ? tree : undefined);
/** The hosts a tree has: this device and the cloud first, then every other that answered or holds a file. */
const hostsOf = (tree: FileTree) => [...new Set([DEVICE, CLOUD, ...tree.states.keys(), ...tree.files.map((f) => f.host)])];
const byOpened = (a: HomeFile, b: HomeFile) => (b.at ?? 0) - (a.at ?? 0) || a.title.localeCompare(b.title);
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
/** Not an app's home file, as its host says or this device knew before it did. */
const listed = (f: HomeFile) => !f.home && !f.liveFile?.home;

function FolderRow({ folder, tree }: { folder: HostFolder; tree: FileTree }) {
  const inside = tree.folders.filter((d) => d.host === folder.host && d.parent === folder.id).length + tree.files.filter((f) => listed(f) && f.host === folder.host && f.folder === folder.id).length;
  return <Row media={<FolderGlyph look={folder} size={40} />} name={folder.name} line={holding(tree, folder.host, "Folder", inside, "item")} to={at(folder.host, folder.id)} />;
}

function FileRow({ file, open }: { file: HomeFile; open: (file: HomeFile) => void }) {
  return <Row media={<FileGlyph app={file.app} size={40} />} name={file.title} line={`${file.app.name} · ${fileLocation(file)}`} onClick={() => open(file)} />;
}

/** An app the person took off Home (`hidden`: the keys its icon is hidden under there) says so, and Add to Home puts it back, under every one of them: Home had its own library for that once. */
function AppRow({ app, launch, hidden = [] }: { app: Pick<AppSummary, "id" | "key" | "name" | "icon" | "description">; launch: (id: string) => void; hidden?: string[] }) {
  return (
    <Row
      media={<AppIcon name={app.name} icon={app.icon} appKey={app.key} />}
      name={app.name}
      line={hidden.length ? "Not on Home" : (snippet(app.description) ?? "App")}
      onClick={() => launch(app.id)}
      end={
        hidden.length > 0 && (
          <Button className="secondary" onClick={() => void setHomeHidden(hidden, false).catch(failed)}>
            Add to Home
          </Button>
        )
      }
    />
  );
}

/**
 * For each app, the keys its icon is hidden under on Home, if the person took it off: read again as the apps change (a
 * change to Home's layout tells of one). An app's icon there goes by its slot's key when it is one of Home's own
 * (lib/public-apps.ts SLOTS), else by its id, and by what stood in for it before it was here.
 */
function useHidden(apps: AppSummary[] | Error | undefined): (app: AppSummary) => string[] {
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    const read = () => void getHomeLayout().then((home) => setHidden(new Set(home.hidden ?? [])), () => {});
    read();
    return onAppsChanged(read);
  }, []);
  const slots = useMemo(() => slotKeys(Array.isArray(apps) ? apps : []), [apps]);
  return (app) => [slots.get(app.id), app.id, ...standInKeys(app.bundleId)].filter((key): key is string => !!key && hidden.has(key));
}

/** The apps on the person's Home that only their other devices have (lib/home-sync.ts), one hidden there too: a press adds it here. */
function useAway(): ReactNode[] {
  const { openFromStore } = useOpenApp(failed);
  const [away, setAway] = useState<NonNullable<SavedHome["away"]>>([]);
  useEffect(() => {
    const read = () => void getHomeLayout().then((home) => setAway(home.away ?? []), () => {});
    read();
    return onAppsChanged(read);
  }, []);
  return away.map(({ key, off, app }) => (
    <li key={key}>
      <AppRow app={{ ...app, id: key, key: app.did }} launch={() => openFromStore(awayEntry(app))} hidden={off ? [key] : []} />
    </li>
  ));
}

/** The person's apps, as they change, without the ones being removed: undefined while they are read. */
function useApps(): AppSummary[] | Error | undefined {
  const apps = useList<AppSummary>(myApps, onAppsChanged);
  const { removing } = useRemovals();
  return Array.isArray(apps) ? apps.filter((a) => !removing.has(a.id)).sort(byName) : apps;
}

/** Every location, folder, app and file, wherever each is, as Browse's Library has them: a kind after another. */
function Everything() {
  const { launch, goFromHere } = useOpenApp(failed);
  const tree = useFiles();
  const apps = useApps();
  const hidden = useHidden(apps);
  const away = useAway();
  if (tree instanceof Error) return <Problem text={tree.message} />;
  const open = (file: HomeFile) => void openHomeFile(file).then(goFromHere(), failed);
  const files = tree ? tree.files.filter(listed).sort(byOpened) : [];
  return (
    <>
      <Unlisted tree={tree} />
      {apps instanceof Error && <Problem text={apps.message} />}
      <SkeletonReveal loading={!tree} skeleton={<RowsSkeleton />}>
        {tree && (
          <>
            <Kind name="Locations" count={hostsOf(tree).length}>
              {hostsOf(tree).map((host) => (
                <li key={host}>
                  <Row media={<HostGlyph host={host} size={40} />} name={hostLabel(host)} line={holding(tree, host, "Location", files.filter((f) => f.host === host).length, "file")} to={at(host)} />
                </li>
              ))}
            </Kind>
            <Kind name="Folders" count={tree.folders.length} partly={tree.states.has(CLOUD) && !tree.late}>
              {[...tree.folders].sort(byName).map((d) => (
                <li key={`${d.host}:${d.id}`}>
                  <FolderRow folder={d} tree={tree} />
                </li>
              ))}
            </Kind>
            <Kind name="Apps" count={Array.isArray(apps) ? apps.length + away.length : 0}>
              {(Array.isArray(apps) ? apps : []).map((a) => (
                <li key={a.id}>
                  <AppRow app={a} launch={(id) => void launch(id)} hidden={hidden(a)} />
                </li>
              ))}
              {away}
            </Kind>
            <Kind name="Files" count={files.length} partly={tree.states.size > 0}>
              {files.map((f) => (
                <li key={f.key}>
                  <FileRow file={f} open={open} />
                </li>
              ))}
            </Kind>
          </>
        )}
      </SkeletonReveal>
    </>
  );
}

function Apps() {
  const { launch } = useOpenApp(failed);
  const apps = useApps();
  const hidden = useHidden(apps);
  const away = useAway();
  if (apps instanceof Error) return <Problem text={apps.message} />;
  return (
    <SkeletonReveal loading={!apps} skeleton={<RowsSkeleton />}>
      {!apps ? null : apps.length + away.length ? (
        <ul className={rowGrid} aria-label="Apps">
          {apps.map((a) => (
            <li key={a.id}>
              <AppRow app={a} launch={(id) => void launch(id)} hidden={hidden(a)} />
            </li>
          ))}
          {away}
        </ul>
      ) : (
        <Empty line="No apps yet." create />
      )}
    </SkeletonReveal>
  );
}

/**
 * The folders and files in one place: with `top`, at the top of every location (the Files tab); else in `host`'s `folder`,
 * or at that host's top. Folders first, by name, then the files, the last opened first.
 */
function Files({ top, host, folder = "" }: { top?: boolean; host?: string; folder?: string }) {
  const { goFromHere } = useOpenApp(failed);
  const tree = useFiles();
  const shown = useMemo(() => {
    const t = tidy(tree);
    if (!t) return { folders: [], files: [] };
    const here = (h: string) => top || h === host;
    return {
      folders: t.folders.filter((d) => here(d.host) && d.parent === folder).sort(byName),
      files: t.files.filter((f) => listed(f) && here(f.host) && (f.folder ?? "") === folder).sort(byOpened),
    };
  }, [tree, top, host, folder]);
  if (tree instanceof Error) return <Problem text={tree.message} />;
  // Not empty until every host has answered.
  const loading = !tree || (!shown.files.length && !shown.folders.length && hostsThat(tree, "loading").length > 0);
  return (
    <>
      <Unlisted tree={tree} />
      <SkeletonReveal loading={loading} skeleton={<RowsSkeleton />}>
        {loading || !tree ? null : shown.folders.length + shown.files.length ? (
          <ul className={rowGrid} aria-label="Files">
            {shown.folders.map((d) => (
              <li key={`${d.host}:${d.id}`}>
                <FolderRow folder={d} tree={tree} />
              </li>
            ))}
            {shown.files.map((f) => (
              <li key={f.key}>
                <FileRow file={f} open={(file) => void openHomeFile(file).then(goFromHere(), failed)} />
              </li>
            ))}
          </ul>
        ) : (
          !unlisted(tree) && <Empty line={top ? "No files yet." : "Nothing here yet."} create={top} />
        )}
      </SkeletonReveal>
    </>
  );
}

/** A location, or a folder in it: the way back up over what it holds. */
function Place({ host, folder }: { host: string; folder: string }) {
  const tree = tidy(useFiles());
  // From the location down to this folder.
  const path: HostFolder[] = [];
  for (let id = folder, n = 0; id && n < 64; n++) {
    const d = tree?.folders.find((f) => f.host === host && f.id === id);
    if (!d) break;
    path.unshift(d);
    id = d.parent;
  }
  const crumb = "inline-flex items-center gap-1.5 py-1 px-2 rounded-full text-inherit no-underline hover:bg-hover [&[aria-current]]:font-medium";
  return (
    <>
      <nav className="flex flex-wrap items-center gap-0.5 mt-4 -mx-2 min-h-9 text-ui leading-ui" aria-label="Where this is">
        <Link className={crumb} to="/library">
          Library
        </Link>
        <Icon name="arrow-right-01" size={12} />
        <Link className={crumb} to={at(host)} aria-current={folder ? undefined : "page"}>
          <HostGlyph host={host} size={16} />
          {hostLabel(host)}
        </Link>
        {path.map((d, i) => (
          <span key={d.id} className="contents">
            <Icon name="arrow-right-01" size={12} />
            <Link className={crumb} to={at(host, d.id)} aria-current={i === path.length - 1 ? "page" : undefined}>
              <FolderGlyph look={d} size={16} />
              {d.name}
            </Link>
          </span>
        ))}
      </nav>
      <div className="mt-8">
        <Files host={host} folder={folder} />
      </div>
    </>
  );
}

/** The apps the person has here: not one only opened (lib/brought.ts), which is in Recents. */
const myApps = async () => mine(await listApps());

/** What `list` has, read again on each change `on` tells of: undefined while it is read, an Error when it couldn't be. */
function useList<T>(list: () => Promise<T[]>, on?: (changed: () => void) => () => void): T[] | Error | undefined {
  const [found, setFound] = useState<T[] | Error>();
  useEffect(() => {
    let stale = false;
    const read = () => void list().then((next) => !stale && setFound(next), (e: unknown) => !stale && setFound(e instanceof Error ? e : new Error(String(e))));
    read();
    const off = on?.(read);
    return () => {
      stale = true;
      off?.();
    };
  }, [list, on]);
  return found;
}

/** The apps being made with the assistant, where a row opens its draft. */
function Drafts() {
  const drafts = useList<DevAppSummary>(listDevApps, onDevAppsChanged);
  const here = useList<AppSummary>(listApps, onAppsChanged);
  const installed = new Set(Array.isArray(here) ? here.map((a) => a.id) : []);
  // Which of them are on Home is known with the apps.
  const loading = !drafts || !here;
  if (drafts instanceof Error) return <Problem text={drafts.message} />;
  const shown = [...(drafts ?? [])].sort((a, b) => b.updatedAt - a.updatedAt);
  return (
    <SkeletonReveal loading={loading} skeleton={<RowsSkeleton />}>
      {loading ? null : shown.length ? (
        <ul className={rowGrid} aria-label="Drafts">
          {shown.map((a) => (
            <li key={a.id}>
              <Row media={<AppIcon name={a.name} icon={a.icon} appKey={a.id} />} name={a.name} line={`${promotedApp(a, installed) ? "On the home screen" : "Draft"} · edited ${ago(a.updatedAt)}`} to={`/dev/${a.id}`} />
            </li>
          ))}
        </ul>
      ) : (
        <Empty line="No drafts yet." create />
      )}
    </SkeletonReveal>
  );
}

/** The assistant's skills (lib/dev-skills.ts): how it does one kind of work, which it reads when that work comes up. A row opens one to read. */
function Skills() {
  const [open, setOpen] = useState<Skill>();
  return (
    <>
      <ul className={rowGrid} aria-label="Skills">
        {SKILLS.map((s) => (
          <li key={s.name}>
            <Row
              media={
                <span className="flex-none grid place-items-center size-10 rounded-md bg-muted text-ink-secondary">
                  <Icon name="sparkles" size={20} />
                </span>
              }
              name={s.title}
              line={s.description}
              onClick={() => setOpen(s)}
            />
          </li>
        ))}
      </ul>
      {open && (
        <Dialog className="[--dialog-width:720px]" dismissOnBackdrop heading={open.title} onClose={() => setOpen(undefined)} actions={<button className={ghostButton}>Close</button>}>
          <div className="-mx-4 max-h-[60vh] flex flex-col">
            <SkillBody skill={open} />
          </div>
        </Dialog>
      )}
    </>
  );
}

/** On the dev server, the repository's apps (apps/): a press runs one from its source with `alto dev`, built again on every change to its folder, and opens its dev link (pages/DevRun.tsx). */
function Repository() {
  const navigate = useNavigate();
  const apps = useList<RepoApp>(listRepoApps);
  if (apps instanceof Error) return <Problem text={apps.message} />;
  const run = (app: RepoApp) => {
    const from = window.location.href;
    say(`Building ${app.name} from the repository…`);
    void runRepoApp(app.dir).then((link) => window.location.href === from && navigate(link), (e: unknown) => say(`Could not run ${app.name}: ${e instanceof Error ? e.message : String(e)}`, true));
  };
  return (
    <SkeletonReveal loading={!apps} skeleton={<RowsSkeleton />}>
      {apps && (
        <ul className={rowGrid} aria-label="Repository">
          {[...apps].sort(byName).map((a) => (
            <li key={a.dir}>
              <Row media={<AppIcon name={a.name} icon={a.icon} appKey={a.dir} />} name={a.name} line={snippet(a.description) ?? "Runs from its source"} onClick={() => run(a)} />
            </li>
          ))}
        </ul>
      )}
    </SkeletonReveal>
  );
}

/** Where there is nothing to list yet, as the kit's empty page is: a quiet line, and Create under it where that makes the first one. */
function Empty({ line, create }: { line: string; create?: boolean }) {
  const add = useAddMenu();
  return (
    <div className={alone}>
      <p>{line}</p>
      {create && <Button onClick={add.start}>Create</Button>}
    </div>
  );
}

/** What went wrong. */
const Problem = ({ text }: { text: string }) => (
  <p className={errorLine} role="alert">
    {text}
  </p>
);

/** What isn't listed and why, with the way back in to a host that signed this Alto out: one at a time, as each is a trip to its page. */
function Unlisted({ tree }: { tree: FileTree | undefined }) {
  const missing = unlisted(tree);
  const signedOut = hostsThat(tree, "unreachable").find(signedOutOf);
  return (
    <>
      {missing && <Problem text={`Some files aren't shown: ${missing}`} />}
      {signedOut && (
        <Button className="secondary mt-3 mb-8" onClick={() => void signInAgain(signedOut, location.pathname).catch(failed)}>
          Sign in again
        </Button>
      )}
    </>
  );
}

/** The rows while they are read, in their own shape. */
const RowsSkeleton = () => (
  <ul className={rowGrid}>
    {[72, 96, 64, 88, 80, 104].map((w) => (
      <li key={w} className="flex items-center gap-3 py-1.5">
        <Skeleton width={40} height={40} radius={10} />
        <span className="flex flex-col gap-2">
          <Skeleton width={w} />
          <Skeleton width={w + 80} />
        </span>
      </li>
    ))}
  </ul>
);
