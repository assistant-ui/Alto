// A new tab's page (lib/tab-ids.ts NEW_TAB_ID), which the strip's plus opens: as a browser's new tab is, a field to
// search from, what the person pinned, the shell's own pages, and what they may want next, the files and apps they used
// last, over Home's wallpaper. Each is a tile: its picture over its name, as Home has its icons. A name typed in the field is searched for
// here, in the page, as Search's dialog finds it (components/QuickOpen.tsx useFound), and the header's bar (AddressBar.tsx).
// Picking anything turns this tab into it, in its place, as an app's start page turns into the file picked there
// (StartPane.tsx). In its corner is a button for every app there is, as a browser's new tab has one, in
// a panel beside the page, as Pages has its own (components/Panels.tsx UnderPanel). Among the shell's pages is Create, as
// a widget (components/CreateWidget.tsx).
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from "react";
import { useNavigate } from "react-router";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { AltoFace } from "../components/AltoFace";
import { AppIcon } from "../components/AppIcon";
import { IconButton } from "../components/Button";
import { CreateWidget, type WidgetSize } from "../components/CreateWidget";
import { FileGlyph } from "../components/Glyph";
import { usePages } from "../components/HeaderNav";
import { Icon } from "../components/Icon";
import { UnderPanel, useIsMobile } from "../components/Panels";
import { Wallpaper } from "../components/Wallpaper";
import { HitIcon, NothingFound, goTo, useFound, type Hit, type Where } from "../components/QuickOpen";
import { alone, appPane, flatBar } from "../components/looks";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { useAssistant } from "../lib/assistant";
import { mine } from "../lib/brought";
import { tabAt } from "../lib/file-addresses";
import { openApp, openHomeFile, type HomeFile } from "../lib/files";
import { isAppItself } from "../lib/live-files";
import { forkRefusal } from "../lib/fork";
import { useOpenedApps } from "../lib/opened-apps";
import { usePinned } from "../lib/pinned";
import { useRemovals } from "../lib/remove-app";
import { markOpenStart } from "../lib/sandbox";
import { say } from "../lib/say";
import { useStorePlace } from "../lib/store-role";
import { NEW_TAB_ID, STORE_PATH, pageTabAt } from "../lib/tab-ids";
import { closeTab, replaceTab, setTabInfo } from "../lib/tabs";
import { useFiles } from "../lib/use-files";
import { useKept } from "../lib/use-kept";
import { renameScreen } from "../lib/windows";

/** The most it suggests: two rows of tiles on a wide screen. */
const SUGGESTED = 12;
/** The most a name typed lists: more of the name finds the rest. */
const FOUND = 12;
/** A pinned app's key among the pins (lib/pinned.ts), beside the files' own keys, as the sidebar has it. */
const appPin = (id: string) => `app:${id}`;

type Thing = { key: string; name: string; picture: ReactNode; open: () => Promise<Where | undefined> };

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

// A tile's picture for what has an icon and no picture of its own (a page of the shell): the icon on a tile, as a file's is (components/Glyph.tsx).
const iconTile = "flex-none grid place-items-center size-14 rounded-[22%] bg-popover text-ink-secondary [box-shadow:inset_0_0_0_1px_var(--tile-edge)] [--icon:28px] [&>svg]:size-7 [&>.agent-dots]:scale-150";

// A thing's tile: its picture, as large as the list around it says (--icon), over its name.
const tile =
  "w-full h-auto flex flex-col items-center gap-2 pt-3 pb-2 px-1 border-0 rounded-[14px] bg-transparent text-ink text-ui leading-ui [font-family:inherit] font-normal outline-none [transition:background-color_120ms_ease-out] [&:is(:hover,:focus-visible)]:bg-[color-mix(in_srgb,var(--kit-hover)_70%,transparent)] active:bg-kit-hover";

function Tile({ thing, onPick }: { thing: Pick<Thing, "name" | "picture">; onPick: () => void }) {
  return (
    <button type="button" className={tile} onClick={onPick}>
      {thing.picture}
      <span className="flex-none max-w-full overflow-hidden text-ellipsis whitespace-nowrap">{thing.name}</span>
    </button>
  );
}

/** How wide the panel of apps is at first, as Pages' panels are, and the least and the most a drag of its edge makes it. */
const APPS_WIDTH = 296;
const APPS_LIMITS = [200, 480] as const;
/** The least the page keeps beside it: with less, the panel is a sheet, as on a phone. */
const PAGE_LEAST = 320;

/**
 * What is in the panel of apps: every app the person has, in Home's order, and under them Create's widget while
 * it is off the page (`onCreateWidget` puts it back). `apps` is undefined until they are read.
 */
function Apps({ apps, onPick, onCreateWidget, onClose, ref }: { apps: Thing[] | undefined; onPick: (app: Thing) => void; onCreateWidget?: () => void; onClose: () => void; ref: Ref<HTMLDivElement> }) {
  const store = useStorePlace().name;
  return (
    <div
      ref={ref}
      className="flex-1 min-h-0 flex flex-col outline-none"
      tabIndex={-1}
      onKeyDown={(e) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        onClose();
      }}
    >
      <header className="flex-none h-11 flex items-center pl-4 pr-2">
        <h2 className="flex-1 min-w-0 m-0 text-body leading-body font-medium">Apps</h2>
        <div className={flatBar}>
          <IconButton icon="cancel-01" label="Close" tip="Close" onClick={onClose} />
        </div>
      </header>
      <div className="flex-1 min-h-0 overflow-y-auto [overscroll-behavior:contain] [scrollbar-width:thin] px-2 pb-2">
        {apps?.length === 0 && <p className="m-0 py-1 px-2 text-ui leading-ui text-kit-ink-2">No apps yet. Find some in {store}.</p>}
        <ul className="list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-1 [--icon:48px]">
          {apps?.map((app) => (
            <li key={app.key} className="min-w-0">
              <Tile thing={app} onPick={() => onPick(app)} />
            </li>
          ))}
        </ul>
        {onCreateWidget && (
          <section className="mt-6" aria-label="Widgets">
            <h3 className="m-0 mb-1 px-2 text-ui leading-ui font-normal text-kit-ink-2">Widgets</h3>
            <div className="w-22">
              <Tile thing={{ name: "Create", picture: <span className={iconTile}><Icon name="add-01" /></span> }} onPick={onCreateWidget} />
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

export function NewTabPane({ active, side }: { active: boolean; side?: boolean }) {
  const navigate = useNavigate();
  const tree = useFiles();
  const pins = usePinned();
  const opened = useOpenedApps();
  const pages = usePages();
  const { removing } = useRemovals();
  // The apps the shell has places of its own for: the assistant's and the store's.
  const assistant = useAssistant()?.did;
  const store = useStorePlace().did;
  const [listed, setApps] = useState<AppSummary[]>();
  useEffect(() => {
    const read = () => void listApps().then(setApps, () => setApps([]));
    read();
    return onAppsChanged(read);
  }, []);
  useEffect(() => setTabInfo(NEW_TAB_ID, { name: "New tab", appKey: NEW_TAB_ID, title: "New tab" }), []);

  const files = useMemo(() => (tree && !(tree instanceof Error) ? tree.files : []), [tree]);
  const apps = useMemo(() => (listed ?? []).filter((a) => !removing.has(a.id) && a.bundleId !== store && a.bundleId !== assistant), [listed, removing, store, assistant]);

  const { pinned, suggested, all } = useMemo(() => {
    const ofFile = (file: HomeFile): Thing => ({ key: file.key, name: file.title, picture: <FileGlyph app={file.app} size={56} />, open: async () => ({ tab: await openHomeFile(file) }) });
    const ofApp = (app: AppSummary): Thing => ({
      key: appPin(app.id),
      name: app.name,
      picture: <AppIcon name={app.name} icon={app.icon} appKey={app.key} />,
      open: async () => {
        const tab = await openApp(app.id);
        return tab ? { tab } : undefined;
      },
    });
    // Which files are an app itself, not a file of it (live-files.ts), or its home file: the app's tile stands for those.
    const here = files.flatMap((f) => f.liveFile ?? []);
    const own = files.filter((f) => !(f.home || (f.liveFile && isAppItself(f.app, f.liveFile, here))));
    // The newest pin first, as the sidebar's Pinned has them.
    const pinned = [...pins].reverse().flatMap((key): Thing[] => {
      const app = apps.find((a) => appPin(a.id) === key);
      const file = own.find((f) => f.key === key);
      return app ? [ofApp(app)] : file ? [ofFile(file)] : [];
    });
    // What was used last, a file or an app, the latest first.
    const used = [
      ...own.flatMap((file) => (file.at && !pins.includes(file.key) ? [{ at: Math.max(file.at, file.updated ?? 0), thing: ofFile(file) }] : [])),
      ...apps.flatMap((app) => (pins.includes(appPin(app.id)) ? [] : [{ at: opened[app.id]?.last ?? 0, thing: ofApp(app) }])),
    ];
    return { pinned, suggested: used.sort((a, b) => b.at - a.at).slice(0, SUGGESTED).map((u) => u.thing), all: mine(apps).map(ofApp) };
  }, [files, apps, pins, opened]);
  // The shell's own pages (components/HeaderNav.tsx): each opens as a tab, in this one's place.
  const places = pages.map((p): Thing => ({ key: p.href, name: p.name, picture: <span className={iconTile}>{p.media}</span>, open: async () => ({ path: p.href }) }));

  /**
   * This tab becomes what was picked, where it is. A file or an app takes its tab and the URL; a page of the shell that
   * opens as a tab takes its place in the strip; any other page is gone to, and this tab is put away; a pane of
   * Settings opens over it. Nothing to open (the person said not now) leaves the page.
   */
  const go = (to: Where | undefined) => {
    if (!to) return;
    if ("settings" in to) return goTo(to, navigate);
    if ("path" in to) {
      // An app that is the store has a tab of its own, which Explore's address opens (Layout.tsx).
      const page = store && to.path === STORE_PATH ? undefined : pageTabAt(to.path);
      if (page) replaceTab(NEW_TAB_ID, page);
      else closeTab(NEW_TAB_ID);
      return navigate(to.path);
    }
    const id = typeof to.tab === "string" ? to.tab : to.tab.id;
    markOpenStart();
    renameScreen(NEW_TAB_ID, id);
    replaceTab(NEW_TAB_ID, id);
    if (tabAt(window.location.pathname)?.id === NEW_TAB_ID) navigate(`/apps/${id}`, { replace: true });
  };
  const pick = (open: () => Promise<Where | undefined>) => void open().then(go, failed);

  // The panel of apps: beside the page, kept open and as wide as it was left on this device, as Pages keeps its own; on a
  // phone, or where the page would be left too little, a sheet, which never comes up by itself.
  const pane = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const read = () => setRoom(pane.current!.clientWidth - 16 - PAGE_LEAST);
    read();
    const sizes = new ResizeObserver(read);
    sizes.observe(pane.current!);
    return () => sizes.disconnect();
  }, []);
  const mobile = useIsMobile();
  const phone = mobile || room < APPS_LIMITS[0];
  const [beside, setBeside] = useKept("alto:new-tab-apps", false);
  const [sheet, setSheet] = useState(false);
  const [kept, setWidth] = useKept("alto:new-tab-apps-width", APPS_WIDTH);
  const width = Math.min(kept, Math.max(APPS_LIMITS[0], room));
  const showsApps = phone ? sheet : beside;
  const setShowsApps = phone ? setSheet : setBeside;
  const appsButton = useRef<HTMLButtonElement>(null);
  const appsPanel = useRef<HTMLDivElement>(null);

  // Create's widget: its size, kept on this device, or "off" once the person took it off the page.
  const [create, setCreate] = useKept<WidgetSize | "off">("alto:new-tab-create", "medium");
  const copies = useMemo(() => mine(apps).filter((a) => !forkRefusal(a)), [apps]);

  // A name typed: what it finds, the best match of each kind first, and the row the keys are on.
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [on, setOn] = useState(0);
  const search = useFound(query);
  const { found, typed, missing } = search;
  const hits: Hit[] = typed ? found.slice(0, FOUND) : [];
  // The field has the keys as the tab comes to the front, as a browser's new tab does; not on a touch screen, where that brings the keyboard up.
  useEffect(() => {
    if (active && !matchMedia("(hover: none)").matches) field.current?.focus({ preventScroll: true });
  }, [active]);

  const tiles = (label: string, things: Thing[], widget?: ReactNode) => (
    <section className="@container flex flex-col gap-2" aria-label={label}>
      <h2 className="m-0 px-1 text-ui leading-ui font-normal text-kit-ink-2">{label}</h2>
      <ul className="list-none m-0 p-0 grid grid-cols-[repeat(auto-fill,minmax(96px,1fr))] gap-1 [--icon:56px]">
        {widget}
        {things.map((t) => (
          <li key={t.key}>
            <Tile thing={t} onPick={() => pick(t.open)} />
          </li>
        ))}
      </ul>
    </section>
  );

  return (
    // Home's wallpaper is behind it, as behind Home: the pane reaches up under the header for it (AppView.tsx .app-host),
    // so the header's glass has the wallpaper too, and what is on the page starts under the header and scrolls over it.
    <div ref={pane} className={`${appPane} new-tab-pane ${active ? " active [.app-host.active_&.app-pane]:visible" : ""}${side ? " side" : ""}`} data-app-id={NEW_TAB_ID} inert={!active}>
      <Wallpaper still={!active} />
      {/* Beside the open panel the page keeps to the room that is left, as beside the shell's own (Layout.tsx .main). */}
      <div
        className="absolute inset-0 overflow-y-auto [overscroll-behavior:contain] pt-[var(--header-h)] motion-safe:[transition:right_300ms_var(--kit-ease)] [.shell:has(.panel-edge[data-sizing])_&]:[transition:none]"
        style={{ right: beside && !phone ? width + 16 : 0 }}
      >
      <div className="absolute top-[calc(var(--header-h)_+_8px)] right-3 z-1">
        <IconButton
          ref={appsButton}
          icon="grid-view"
          label="Apps"
          tip="Apps"
          aria-expanded={showsApps}
          onClick={(e) => {
            setShowsApps(!showsApps);
            // Opened from the keyboard, the panel has the focus next.
            if (!showsApps && e.detail === 0) requestAnimationFrame(() => appsPanel.current?.focus({ preventScroll: true }));
          }}
        />
      </div>
      <div className="w-full max-w-160 my-0 mx-auto pt-[min(14vh,120px)] px-4 pb-[calc(32px_+_var(--safe-bottom))] flex flex-col gap-8" role="region" aria-label="New tab">
        <div className="flex flex-col items-center gap-6">
          <AltoFace size={48} />
          <label className="flex items-center gap-2.5 w-full max-w-120 h-11 py-0 px-4 rounded-full bg-kit-surface text-(color:--kit-ink-3) shadow-kit-pill cursor-text [&>svg]:flex-none">
            <Icon name="search-01" size={16} />
            <input
              ref={field}
              type="text"
              role="combobox"
              className="flex-1 min-w-0 h-full p-0 border-0 rounded-none bg-transparent text-ink text-body leading-body [font-family:inherit] outline-none placeholder:text-(color:--kit-ink-3)"
              aria-label="Search"
              aria-autocomplete="list"
              aria-controls="new-tab-found"
              aria-expanded={hits.length > 0}
              aria-activedescendant={hits[on] ? `new-tab-found-${on}` : undefined}
              placeholder="Search apps, files and settings"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="go"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setOn(0);
              }}
              onKeyDown={(e) => {
                // While an input method is choosing a word, its keys are its own (QuickOpen.tsx).
                if (composing(e) || (e.key === "Enter" && commitFirst(e))) return;
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  if (hits.length) setOn((on + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  if (hits[on]) pick(hits[on].open);
                } else if (escapes(e) && query) {
                  e.preventDefault();
                  setQuery("");
                }
              }}
            />
          </label>
        </div>
        {typed ? (
          // What the name finds, in the tiles' place: a row each, its kind at its end; the keys' row is lit.
          hits.length ? (
            <ul id="new-tab-found" className="list-none m-0 p-0 flex flex-col gap-0.5" role="listbox" aria-label="Found">
              {hits.map((h, i) => (
                <li key={h.key} role="presentation">
                  <button
                    type="button"
                    id={`new-tab-found-${i}`}
                    role="option"
                    aria-selected={i === on}
                    tabIndex={-1}
                    className="w-full h-10 flex items-center gap-2.5 py-0 px-3 border-0 rounded-[10px] bg-transparent text-ink text-ui leading-ui [font-family:inherit] font-normal text-start outline-none [--icon:20px] [&_.icon-tile]:rounded-xs aria-selected:bg-kit-hover"
                    // A press keeps the caret in the field, so typing goes on.
                    onMouseDown={(e) => e.preventDefault()}
                    onPointerMove={() => i !== on && setOn(i)}
                    onClick={() => pick(h.open)}
                  >
                    <HitIcon icon={h.icon} />
                    <span className="flex-1 min-w-0 overflow-hidden text-ellipsis whitespace-nowrap">
                      {h.name}
                      {h.ext && <span className="text-(color:--kit-ink-3)">.{h.ext}</span>}
                      {h.within && <span className="text-(color:--kit-ink-3)"> in {h.within}</span>}
                    </span>
                    <span className="flex-none text-caption leading-caption text-(color:--kit-ink-3)">{h.group}</span>
                  </button>
                </li>
              ))}
              {(found.length > FOUND || missing.length > 0) && (
                <li role="presentation" className="px-3 pt-2 text-(color:--kit-ink-2) text-ui leading-ui">
                  {found.length > FOUND && <p className="m-0">{found.length - FOUND} more. Type more of the name to find them.</p>}
                  {missing.map((text) => <p key={text} className="m-0" role="alert">{text}</p>)}
                </li>
              )}
            </ul>
          ) : (
            <div className={alone}>
              <NothingFound search={search} />
              {missing.map((text) => <p key={text} role="alert">{text}</p>)}
            </div>
          )
        ) : (
          <>
            {pinned.length > 0 && tiles("Pinned", pinned)}
            {tiles("Alto", places, create !== "off" && <CreateWidget size={create} copies={copies} onSize={setCreate} onRemove={() => setCreate("off")} />)}
            {suggested.length > 0 && tiles("Suggested", suggested)}
          </>
        )}
      </div>
      </div>
      {showsApps && (
        <UnderPanel at="right" sheet={phone} label="Apps" width={width} limits={[APPS_LIMITS[0], Math.min(APPS_LIMITS[1], room)]} onWidth={setWidth}>
          <Apps
            ref={appsPanel}
            apps={listed && all}
            onPick={(app) => pick(app.open)}
            onCreateWidget={create === "off" ? () => setCreate("medium") : undefined}
            onClose={() => {
              setShowsApps(false);
              appsButton.current?.focus({ preventScroll: true });
            }}
          />
        </UnderPanel>
      )}
    </div>
  );
}
