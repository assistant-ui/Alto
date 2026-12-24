// Explore, the privacy policy and the terms as pages of the shell, under its bars and beside its sidebar: the landing
// page's own code draws them (workers/dashboard/explore/Explore.tsx), in the landing page's own styles. Those are its
// files as they are, each kept inside this page's element (explore/scoped-css.ts), so they look here as they do there
// and restyle nothing else of the shell. The design system's dialogs over the page (search, cookies) go in this element
// too (data-ds-root, explore/ds/index.ts).
import "../../explore/in-shell.css";
import "../../explore/ds/tokens.css?scoped";
import "../../explore/ds/bundle.css?scoped";
import "../../explore/explore.css?scoped";
import "../../../../apps/examples/gallery/diagram.css?scoped";
import "../../explore/dark.css?scoped";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useNavigate } from "react-router";
import apps from "virtual:store-apps";
import { copyOf } from "../../app-moves";
import { Explore as LandingPage, type InShell } from "../../explore/Explore";
import type { App, Tool } from "../../explore/AppDetails";
import type { Page } from "../../explore/pages";
import { listApps, onAppsChanged, setHomeHidden, type AppSummary } from "../lib/apps";
import { loadCatalog, loadUnpublished, storeApp, storeTools, type CatalogApp } from "../lib/catalog";
import { useAccount } from "../lib/cloud";
import { standInKeys } from "../lib/public-apps";
import { say } from "../lib/say";
import { signIn } from "../lib/sign-in";
import { ConfirmDialog } from "../components/HomeSheets";
import { useOpenApp } from "../lib/use-open-app";
import { onThemeChanged, setTheme, shellScheme } from "../lib/theme";

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

/** Each app's tools as they were read, by its DID, so its details open again without another read. */
const TOOLS = new Map<string, Promise<Tool[] | null>>();

/**
 * The store behind the page's list, signed in: an app's + adds it to the person's apps, right there, and says so; one that
 * is here has a tick, which opens it. Undefined for a guest, whose + goes to Home or to sign-in as on the landing page.
 * The page's own list is everyone's. What only the team sees is among it for whoever may read it, marked: the apps
 * offered to the team alone, which the catalog has for the team (../../team-apps.ts), and the ones not published yet.
 */
function useStore(): InShell["store"] {
  const signedIn = useAccount().status === "signed-in";
  const { launch } = useOpenApp(failed);
  const [catalog, setCatalog] = useState<CatalogApp[]>();
  const [unpublished, setUnpublished] = useState<CatalogApp[]>([]);
  const [mine, setMine] = useState<AppSummary[]>([]);
  /** The apps being added now, by their DIDs. */
  const [adding, setAdding] = useState<string[]>([]);
  useEffect(() => {
    if (!signedIn) return;
    let stale = false;
    // Neither is told of here: a + that needs the catalog reads it again, and says why it can't.
    void loadCatalog().then((list) => !stale && setCatalog(list), () => {});
    void loadUnpublished().then((list) => !stale && setUnpublished(list), () => {});
    const read = () => void listApps().then((list) => !stale && setMine(list), () => {});
    read();
    const off = onAppsChanged(read);
    return () => {
      stale = true;
      off();
      setCatalog(undefined);
      setUnpublished([]);
    };
  }, [signedIn]);
  const more = useMemo(() => {
    const listed = new Set(apps.map((a) => a.did));
    const row = ({ id, name, category = "", description, needs, publisher, icon }: CatalogApp): App => ({ name, did: id, category, description, needs, publisher, icon, team: true });
    return [
      ...(catalog ?? []).filter((c) => !listed.has(c.id)).map(row),
      // One with no build uploaded, and no copy here, has nothing to add.
      ...unpublished.map((c) => ({ ...row(c), soon: !c.latest && !copyOf(mine, c.id) })),
    ];
  }, [catalog, unpublished, mine]);
  if (!signedIn) return undefined;
  const entry = (list: CatalogApp[], did: string) => [...list, ...unpublished].find((c) => c.id === did);
  const add = async ({ did, name }: App) => {
    if (adding.includes(did)) return;
    setAdding((dids) => [...dids, did]);
    say(`Adding ${name}…`);
    try {
      const c = entry(catalog ?? (await loadCatalog()), did);
      if (!c) throw new Error(`${name} isn't open to your account yet.`);
      await storeApp(c);
      say(`${name} added`);
    } catch (e) {
      failed(e);
    } finally {
      setAdding((dids) => dids.filter((d) => d !== did));
    }
  };
  return {
    more,
    catalog: catalog && "/apps/catalog.json",
    adding: ({ did }) => adding.includes(did),
    has: ({ did }) => !!copyOf(mine, did),
    add: (app) => void add(app),
    open: ({ did }) => void launch(copyOf(mine, did)!.id),
    tools: async ({ did }) => {
      const c = entry(catalog ?? (await loadCatalog()), did);
      if (!c) return null;
      const read = TOOLS.get(did) ?? storeTools(c).catch(() => null);
      TOOLS.set(did, read);
      return read;
    },
  };
}

export function Explore({ page }: { page: Page }) {
  const navigate = useNavigate();
  const member = useAccount().status === "signed-in";
  const store = useStore();
  const toHome = ({ did }: App) => {
    // Off Home under what stands for it before it is here, or, hidden there since, under its own id.
    void listApps()
      .then((apps) => setHomeHidden([...standInKeys(did), ...(copyOf(apps, did) ? [copyOf(apps, did)!.id] : [])], false))
      .then(() => navigate("/"), failed);
  };
  /** The app whose + someone signed out pressed: it says why it leaves for sign-in, before it does. */
  const [wanted, setWanted] = useState<App>();
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  // Each of the three starts at its top: the shell's page is what scrolls.
  useEffect(() => void document.querySelector(".main")?.scrollTo(0, 0), [page]);
  return (
    // The landing page says of its document that it scrolls and is as tall as the window: here the shell's page scrolls, and this fills it.
    // Its ground runs up under the shell's bars, which float over the page. Each with !, as the page's own styles are outside a layer and would win.
    <>
      <div className="explore-page flex-1 min-w-0 box-border! min-h-[calc(100%_+_var(--header-h))]! overflow-visible! -mt-[var(--header-h)]! pt-[var(--header-h)]!" data-ds-root data-theme={dark ? "dark" : "light"}>
        <LandingPage shell={{ page, member, dark, setDark: (on) => setTheme(on ? "dark" : "light"), go: (path) => void navigate(path), toHome, needsAccount: setWanted, store }} />
      </div>
      {wanted && (
        // Out of the page above, whose own styles would restyle it.
        <ConfirmDialog title={`Add ${wanted.name}`} text={`Adding ${wanted.name} takes an account. Sign in or create one.`} action="Sign in" harmless onClose={() => setWanted(undefined)} onConfirm={() => signIn("/explore")} />
      )}
    </>
  );
}
