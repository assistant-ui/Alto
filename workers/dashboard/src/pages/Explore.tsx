// Explore, the docs, the privacy policy and the terms as pages of the shell, under its bars and beside its sidebar: the landing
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
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate } from "react-router";
import { copyOf } from "../../app-moves";
import { Explore as LandingPage, type InShell } from "../../explore/Explore";
import type { App } from "../../explore/AppDetails";
import { listApps, onAppsChanged, setHomeHidden, type AppSummary } from "../lib/apps";
import { loadCatalog, loadUnpublished, storeApp, type CatalogApp } from "../lib/catalog";
import { useAccount } from "../lib/cloud";
import { mine as added } from "../lib/brought";
import { addedByPerson } from "../lib/first-open";
import { standInKeys } from "../lib/public-apps";
import { say } from "../lib/say";
import { signIn } from "../lib/sign-in";
import { rowsBeside, toolsOf } from "../lib/store-lists";
import { ConfirmDialog } from "../components/HomeSheets";
import { useOpenApp } from "../lib/use-open-app";
import { onThemeChanged, setTheme, shellScheme } from "../lib/theme";

const failed = (e: unknown) => say(e instanceof Error ? e.message : String(e), true);

/**
 * The store behind the page's list, signed in: an app's + adds it to the person's apps, right there, and says so; one that
 * is here has a tick, which opens it. Undefined for a guest, whose + goes to Home or to sign-in as on the landing page.
 * The page's own list is everyone's. What only the team sees is among it for whoever may read it, marked (lib/store-lists.ts).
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
    const read = () => void listApps().then((list) => !stale && setMine(added(list)), () => {});
    read();
    const off = onAppsChanged(read);
    return () => {
      stale = true;
      off();
      setCatalog(undefined);
      setUnpublished([]);
    };
  }, [signedIn]);
  const more = useMemo(() => rowsBeside(catalog ?? [], unpublished, mine), [catalog, unpublished, mine]);
  if (!signedIn) return undefined;
  const entry = (list: CatalogApp[], did: string) => [...list, ...unpublished].find((c) => c.id === did);
  const add = async ({ did, name }: App) => {
    if (adding.includes(did)) return;
    setAdding((dids) => [...dids, did]);
    say(`Adding ${name}…`);
    try {
      const c = entry(catalog ?? (await loadCatalog()), did);
      if (!c) throw new Error(`${name} isn't open to your account yet.`);
      // Theirs from now on, also when a link had brought it here.
      await addedByPerson((await storeApp(c)).id);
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
      return c ? toolsOf(c) : null;
    },
  };
}

export function Explore() {
  const { pathname: path } = useLocation();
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
  // Each of them starts at its top, but at a heading its link names: the shell's page is what scrolls. Drawn for its tab's picture (components/LiveTab.tsx) it is in no page.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => void (location.hash || root.current?.closest(".main")?.scrollTo(0, 0)), [path]);
  return (
    // The shell's .main scrolls. self-start lets the page grow past the viewport so its background reaches the footer.
    // Mirror the shell's top and bottom padding so the background also covers the header and the phone's safe area.
    <>
      <div
        ref={root}
        className="explore-page flex-1 self-start min-w-0 box-content! min-h-full! overflow-visible! -mt-[var(--header-h)]! pt-[var(--header-h)]! -mb-[var(--safe-bottom)]! pb-[var(--safe-bottom)]!"
        data-ds-root
        data-theme={dark ? "dark" : "light"}
      >
        <LandingPage shell={{ path, member, dark, setDark: (on) => setTheme(on ? "dark" : "light"), go: (to, replace) => void navigate(to, { replace }), toHome, needsAccount: setWanted, store }} />
      </div>
      {wanted && (
        // Out of the page above, whose own styles would restyle it.
        <ConfirmDialog title={`Add ${wanted.name}`} text={`Adding ${wanted.name} takes an account. Sign in or create one.`} action="Sign in" harmless onClose={() => setWanted(undefined)} onConfirm={() => signIn("/explore")} />
      )}
    </>
  );
}
