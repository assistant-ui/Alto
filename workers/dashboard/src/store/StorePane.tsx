import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { Button, IconButton, ghostButton } from "../components/Button";
import { IconSwap } from "../components/Icon";
import { AppList, AppsSkeleton, type AppsItem } from "../components/HomeSheets";
import { Panels, usePanels } from "../components/Panels";
import { toggleChat } from "../components/Sidebar";
import { Skeleton, SkeletonReveal } from "../components/SkeletonReveal";
import { copyOf } from "../../app-moves";
import { getHomeLayout, listApps, onAppsChanged, setHomeHidden, type AppSummary } from "../lib/apps";
import { loadCatalog, storeTools, type CatalogApp } from "../lib/catalog";
import { useAccount } from "../lib/cloud";
import { getSalt } from "../lib/origins";
import { standInKeys } from "../lib/public-apps";
import { openSettings } from "../lib/sandbox";
import type { McpTool } from "../lib/swbn/mcp-listing";
import { setTabInfo } from "../lib/tabs";
import { BUILTIN_APPS, STORE_ID } from "../lib/tab-ids";
import { useOpenApp, type StoreItem } from "../lib/use-open-app";
import { errorLine, floatBar, activeLook, appPane } from "../components/looks";

const storeEmpty = "store-empty mt-4 mx-0 mb-0 text-muted-foreground";

const storeSearch = "store-search w-0 min-w-0 h-7 p-0 border-0 [outline:0] [background:none] text-foreground [font-family:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-[length:13px] opacity-0 [transition:width_220ms_cubic-bezier(0.215,0.61,0.355,1),padding_220ms_cubic-bezier(0.215,0.61,0.355,1),opacity_150ms_ease-out] placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden pointer-coarse:text-[length:16px]";


/** The shelves, in order: an app's `category` in the catalog, and the shelf's name. An app with another category is on the last. */
const SHELVES: [key: string, label: string][] = [["start", "Start"], ["system", "System"], ["create", "Create"], ["voice", "Voice"], ["accounts", "Personal"], ["agents", "Agents"], ["developer", "Developer"], ["other", "Other"]];
const shelfOf = (category?: string) => (SHELVES.some(([key]) => key === category) ? category! : "other");

/** A picture of an app's own page, where the explore page has one (explore/AppDetails.tsx), by its name in lower case with dashes. */
const PREVIEWS = import.meta.glob<string>("../../explore/previews/*.jpg", { eager: true, import: "default" });
const preview = (name: string) => PREVIEWS[`../../explore/previews/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`];

/** The System shelf's order: Alto's own first, then the store's other system apps as the catalog has them. */
const SYSTEM_FIRST = ["App Store", "Files", "Browse", "Settings", "Assistant", "Agents"];
const systemRank = (name: string) => (SYSTEM_FIRST.indexOf(name) + 1 || SYSTEM_FIRST.length + 1);

/** A card on a shelf: a store app, or a part of Alto itself (Settings, the assistant, Agents), which is always here and only opens. The App Store lists itself too: Add puts its icon back on Home. `toHome`: an app here that is off Home, put back on it. */
type StoreApp = AppsItem & { shelf: string; publisher: string; about: string; needs?: string; /** The store's entry: none for a part of Alto. */ app?: CatalogApp; toHome?: () => void };

/** The store's apps under their shelves. A press on one shows its details in the panel beside them. */
function Shelves({ items, shown, onPick }: { items: StoreApp[]; shown?: string; onPick: (id: string) => void }) {
  const { isOpen, toggle } = usePanels();
  const open = isOpen("right");
  return SHELVES.map(([key, label]) => [label, items.filter((a) => a.shelf === key).sort((a, b) => (key === "system" ? systemRank(a.name) - systemRank(b.name) : 0))] as const)
    .filter(([, shelf]) => shelf.length)
    .map(([label, shelf]) => (
      // A category's apps, under its name.
      <section key={label} className="store-shelf mt-7 [&_h2]:m-0 [&_h2]:text-body [&_h2]:leading-body [&_h2]:font-normal [&_.app-list]:mt-2.5">
        <h2>{label}</h2>
        <AppList label={label} items={shelf.map((a) => ({ ...a, selected: open && a.key === shown, details: () => (onPick(a.key), open || toggle("right")) }))} />
      </section>
    ));
}

/** Shows and hides the details panel, in the bar with Search and Reload: filled while the panel is open. */
function DetailsToggle() {
  const { isOpen, toggle } = usePanels();
  const open = isOpen("right");
  const label = open ? "Hide details" : "Show details";
  return (
    <IconButton label={label} tip={label} shortcut="mod+i" aria-expanded={open} onClick={() => toggle("right")}>
      <IconSwap name={open ? "sidebar-right" : "layout-align-right"} />
    </IconButton>
  );
}

/** Each app's tools as they were read, by its DID, so its details open again without another read. */
const TOOLS = new Map<string, Promise<McpTool[] | null>>();

/** The tools the app's files serve agents (its build's listing, storeTools): each one's name and what it does. */
function Tools({ app }: { app: CatalogApp }) {
  /** Undefined until read; null when the build lists none or can't be read. */
  const [tools, setTools] = useState<{ id: string; tools: McpTool[] | null }>();
  useEffect(() => {
    let gone = false;
    const read = TOOLS.get(app.id) ?? storeTools(app).catch(() => null);
    TOOLS.set(app.id, read);
    void read.then((list) => !gone && setTools({ id: app.id, tools: list }));
    return () => {
      gone = true;
    };
  }, [app]);
  const list = tools?.id === app.id ? tools.tools : undefined;
  return (
    <section className="store-tools [&_h3]:mt-0 [&_h3]:mx-0 [&_h3]:mb-2 [&_h3]:text-body [&_h3]:leading-body [&_h3]:font-medium [&_ul]:list-none [&_ul]:m-0 [&_ul]:p-0 [&_li]:flex [&_li]:flex-col [&_li]:gap-0.5 [&_li]:py-2.5 [&_li]:px-0 [&_li]:border-t [&_li]:border-t-line [&_li]:select-text [&_code]:text-ui [&_code]:leading-ui [&_code]:wrap-anywhere [&_li>span]:m-0 [&_li>span]:text-muted-foreground [&_li>span]:text-ui [&_li>span]:leading-ui [&_li>span]:wrap-anywhere [&_p]:m-0 [&_p]:text-muted-foreground [&_p]:text-ui [&_p]:leading-ui [&_p]:wrap-anywhere">
      <h3>Tools</h3>
      <SkeletonReveal
        loading={list === undefined}
        skeleton={
          <span className="skeleton-lines gap-2">
            <Skeleton width={96} />
            <Skeleton width={220} />
          </span>
        }
      >
        {list?.length ? (
          <ul>
            {list.map((t) => (
              <li key={t.name}>
                <code>{t.name}</code>
                {t.description && <span>{t.description}</span>}
              </li>
            ))}
          </ul>
        ) : (
          list !== undefined && <p>None listed in this build.</p>
        )}
      </SkeletonReveal>
    </section>
  );
}

/** One app's details, as the explore page's (explore/AppDetails.tsx): what it is, who it is by, its button, a picture of it, what to know, and its tools for agents. */
function Details({ item }: { item: StoreApp }) {
  const picture = preview(item.name);
  return (
    // One app's details, as the explore page's: its icon, name and button, what it is for, a picture of it, then one
    // fact a row.
    <article className="store-details flex flex-col gap-5 pt-5 px-5 pb-[calc(24px_+_var(--safe-bottom))] text-body leading-body [.panel-sheet_&]:pt-2 [&>header]:[--icon:56px] [&>header]:grid [&>header]:grid-cols-[auto_minmax(0,1fr)_auto] [&>header]:items-center [&>header]:gap-3.5 [&_h2]:m-0 [&_h2]:text-heading [&_h2]:leading-heading [&_h2]:font-medium [&_h2]:wrap-anywhere [&>header_p]:m-0 [&>header_p]:text-muted-foreground [&>header_p]:text-ui [&>header_p]:leading-ui [&>header_p]:wrap-anywhere [&>p]:m-0 [&>p]:wrap-anywhere [&>p]:text-pretty [&>p]:select-text [&>img]:block [&>img]:w-full [&>img]:h-auto [&>img]:aspect-[8/5] [&>img]:rounded-md [&>img]:bg-muted [&>img]:object-cover [&>img]:[object-position:top] [&>img]:[box-shadow:0_0_0_1px_var(--line)] [&_dl]:flex [&_dl]:flex-col [&_dl]:m-0 [&_dl>div]:grid [&_dl>div]:grid-cols-[104px_minmax(0,1fr)] [&_dl>div]:gap-4 [&_dl>div]:py-2.5 [&_dl>div]:px-0 [&_dl>div]:border-t [&_dl>div]:border-t-line [&_dt]:text-muted-foreground [&_dd]:m-0 [&_dd]:wrap-anywhere [&_dd]:select-text">
      <header>
        <AppIcon name={item.name} icon={item.icon} appKey={item.appKey} />
        <div>
          <h2>{item.name}</h2>
          <p>By {item.publisher}</p>
        </div>
        <div className="flex flex-wrap justify-end gap-1.5">
          {item.toHome && <Button className="secondary" onClick={item.toHome}>Add to Home</Button>}
          <Button disabled={item.onHome} onClick={item.open}>{item.onHome ? "On Home" : item.added ? "Open" : "Add"}</Button>
        </div>
      </header>
      <p>{item.about}</p>
      {picture && <img src={picture} alt="" width={800} height={500} />}
      <dl>
        <div>
          <dt>Developer</dt>
          <dd>{item.publisher}</dd>
        </div>
        <div>
          <dt>Category</dt>
          <dd>{SHELVES.find(([key]) => key === item.shelf)![1]}</dd>
        </div>
        {item.needs && (
          <div>
            <dt>Needs</dt>
            <dd>{item.needs.charAt(0).toUpperCase() + item.needs.slice(1)}</dd>
          </div>
        )}
        <div>
          <dt>{item.key === STORE_ID ? "On Home" : "In your apps"}</dt>
          <dd>{item.added ? "Yes" : "Not yet"}</dd>
        </div>
      </dl>
      {item.app && <Tools app={item.app} />}
    </article>
  );
}

/**
 * The built-in App Store, an app of the shell's own in a tab (/apps/store), for the store's members
 * (workers/dashboard/store.ts): the store's apps by shelf, each a card with Open once it is in your apps and Add until
 * then. One opens its copy here, and is added first when there is none (useOpenApp's storeList). A press on a card
 * shows the app's details in a panel at the right (Panels), a sheet on a phone.
 */
export function StorePane({ id, active, side }: { id: string; active: boolean; side?: boolean }) {
  /** The store's catalog, or why it didn't load; a count that reads it again. */
  const [catalog, setCatalog] = useState<CatalogApp[] | Error>();
  const [reread, setReread] = useState(0);
  const [apps, setApps] = useState<AppSummary[]>([]);
  /** The icons that are off Home (lib/apps.ts SavedHome). */
  const [offHome, setOffHome] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** What the list is narrowed to, and whether its field is open in the bar. */
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  /** The app whose details the panel shows: the last one pressed, so it stays drawn while the panel closes. */
  const [shown, setShown] = useState<string>();
  const navigate = useNavigate();
  const signedIn = useAccount().status === "signed-in";
  const { opening, storeList } = useOpenApp((e) => setError(e instanceof Error ? e.message : String(e)));

  // The field takes the typing once it is open: it is inert until then.
  useEffect(() => {
    if (searching) field.current?.focus();
  }, [searching]);

  useEffect(() => setTabInfo(id, { ...BUILTIN_APPS.store, title: "App Store\nApps to add to your home screen" }), [id]);

  useEffect(() => {
    let stale = false;
    void loadCatalog().then(
      (list) => !stale && setCatalog(list),
      (e: Error) => !stale && setCatalog(e),
    );
    return () => {
      stale = true;
    };
  }, [reread]);

  // Recover this install's salt while the person browses. Only an open contacts an app's origin.
  useEffect(() => {
    if (active && Array.isArray(catalog) && catalog.length && navigator.onLine) void getSalt().catch(() => {});
  }, [active, catalog]);

  useEffect(() => {
    let stale = false;
    const refresh = () => {
      void listApps().then((list) => !stale && setApps(list), () => {});
      void getHomeLayout().then((home) => !stale && setOffHome(home.hidden ?? []), () => {});
    };
    refresh();
    const off = onAppsChanged(refresh);
    return () => {
      stale = true;
      off();
    };
  }, []);

  const putOnHome = (keys: string[]) => void setHomeHidden(keys, false).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  /** Every key an app here may be off Home by, when it is. The Files app is never on it: the library has it. */
  const hiddenBy = (c: CatalogApp) => {
    const copy = copyOf(apps, c.id);
    const keys = copy ? [copy.id, ...standInKeys(c.id)] : [];
    return !keys.includes("files") && keys.some((k) => offHome.includes(k)) ? keys : undefined;
  };
  const toItem = ({ app: c, added, description, open }: StoreItem): StoreApp => ({
    toHome: hiddenBy(c) && (() => putOnHome(hiddenBy(c)!)),
    app: c,
    shelf: shelfOf(c.category),
    publisher: c.publisher,
    about: c.description,
    needs: c.needs,
    key: c.id,
    appKey: c.id,
    name: c.name,
    icon: c.icon,
    status: opening.includes(c.id) ? "Opening…" : undefined,
    added,
    description,
    open,
  });
  // Alto's own, on the System shelf beside the store's: always here, so each only opens. Agents is the cloud's: only signed in.
  const own = (key: string, name: string, icon: string, about: string, open: () => void, needs?: string): StoreApp => ({ shelf: "system", publisher: "Alto", key, appKey: key, name, icon, description: about, about, needs, added: true, open });
  const onHome = !offHome.includes(STORE_ID);
  const builtin = [
    { ...own(STORE_ID, BUILTIN_APPS.store.name, BUILTIN_APPS.store.icon, "Apps to add to Alto. Right-click Home, or touch and hold it, to open it.", () => putOnHome([STORE_ID])), description: "Apps to add to Alto.", added: onHome, onHome },
    own("settings", "Settings", "/icons/settings.svg", "AI and voice, app permissions, your account and how Alto looks.", () => openSettings()),
    own("assistant", "Assistant", "/icons/icon.svg", "Chat with Alto, in a panel beside what you have open.", toggleChat),
    ...(signedIn ? [own("agents", "Agents", "/icons/agents.svg", "Your coding agents' sessions in the cloud.", () => navigate("/agents"), "sign-in")] : []),
  ];
  const list = (needle: string) => {
    const { items, empty } = storeList(Array.isArray(catalog) ? catalog : [], apps, needle);
    return { items: [...items.map(toItem), ...builtin.filter((a) => a.name.toLowerCase().includes(needle.trim().toLowerCase()))], empty };
  };
  const listed = list(query);
  const items = listed.items;
  const all = query ? list("").items : items;

  // From the whole catalog, so a search that hides its card leaves the panel as it is.
  const detailed = all.find((a) => a.key === shown);

  return (
    // The Store's bar, as the kit's .bar: pills 7px from the top and 8px from the sides, what acts on the list at the
    // right. The column scrolls under it and fades out before the pills.
    <div className={`${appPane} store-pane [overscroll-behavior:contain] overflow-hidden [&_.panels_.panel-header]:hidden ${active ? ` ${activeLook}` : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active}>
      <Panels right={detailed ? <Details item={detailed} /> : null} names={{ right: "details" }} sizes={{ right: ["22rem", "18rem", "32rem"] }}>
      {/* The bar: the kit's pills, floating over the column that scrolls under them. */}
      <header className="store-bar absolute top-[7px] right-[max(8px,var(--safe-right))] bottom-auto left-[max(8px,var(--safe-left))] z-1 flex items-center justify-end gap-1.5 pointer-events-none [&>*]:pointer-events-auto">
        <div className={floatBar}>
          <IconButton
            label="Search"
            tip="Search"
            icon="search-01"
            aria-expanded={searching}
            onClick={() => (setSearching(!searching), setQuery(""))}
          />
          {/* Search opens in its pill, after its button, and closes the same way. */}
          <input
            ref={field}
            className={searching ? `${storeSearch} open [&.store-search]:w-37.5 [&.store-search]:py-0 [&.store-search]:pr-2 [&.store-search]:pl-1 [&.store-search]:opacity-100` : storeSearch}
            type="search"
            placeholder="Search apps"
            aria-label="Search apps"
            inert={!searching}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (setSearching(false), setQuery(""))}
          />
          <IconButton label="Reload" tip="Reload" icon="refresh" onClick={() => (setCatalog(undefined), setReread((n) => n + 1))} />
          {detailed && <DetailsToggle />}
        </div>
      </header>
      <div className="store [&_h1]:mt-0 [&_h1]:mx-0 [&_h1]:mb-2 [&_h1]:text-title-lg [&_h1]:font-normal [&_h1]:tracking-[-0.02em] w-full my-0 mx-auto flex-1 max-w-none min-h-0 pt-18 px-[max(16px,calc(50%_-_304px))] pb-[calc(32px_+_var(--safe-bottom))] overflow-y-auto [overscroll-behavior:contain] [mask-image:linear-gradient(transparent_16px,#000_60px)]">
        <h1>App Store</h1>
        {error && (
          <p className={`${errorLine} [.popover.tab-tools_&]:m-1 [.popover.tab-tools_&]:rounded-sm [.popover.tab-tools_&]:text-danger [.popover.tab-tools_&]:bg-danger-soft`} role="alert">
            {error}
          </p>
        )}
        {catalog instanceof Error ? (
          <p className={storeEmpty} role="alert">
            {catalog.message}{" "}
            <button type="button" className={ghostButton} onClick={() => (setCatalog(undefined), setReread((n) => n + 1))}>
              Try again
            </button>
          </p>
        ) : (
          <SkeletonReveal loading={!catalog} skeleton={<AppsSkeleton view="list" />}>
            {catalog && (items.length ? <Shelves items={items} shown={shown} onPick={setShown} /> : <p className={storeEmpty}>{listed.empty}</p>)}
          </SkeletonReveal>
        )}
      </div>
      </Panels>
    </div>
  );
}
