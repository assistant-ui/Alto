// Explore, the docs, the privacy policy and the terms as pages of the shell, under its bars and beside its sidebar: the landing
// page's own code draws them (workers/dashboard/explore/explore.tsx), in the landing page's own styles. Those are its
// files as they are, each kept inside this page's element (explore/scoped-css.ts), so they look here as they do there
// and restyle nothing else of the shell. The design system's dialogs over the page (search, cookies) go in this element
// too (data-ds-root, explore/ds/index.ts).
import "../../explore/in-shell.css";
import "../../explore/ds/tokens.css?scoped";
import "../../explore/ds/bundle.css?scoped";
import "../../explore/explore.css?scoped";
import "../../explore/docs.css?scoped";
import "../../../../apps/examples/gallery/diagram.css?scoped";
import "../../explore/dark.css?scoped";
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { keepPlaces, type Places } from "alto-ui/places";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import { copyOf } from "../../app-moves";
import { Explore as LandingPage, GUEST_APPS } from "../../explore/explore";
import { PlacesHere } from "../../explore/places";
import type { App } from "../../explore/app-details";
import { listApps } from "../apps/records/store";
import { showOnHome } from "../shell/home/actions";
import { useAccount } from "../account/session";
import { addedByPerson } from "../lib/first-open";
import { FOR_GUESTS } from "../lib/public-apps";
import { signIn } from "../account/sign-in/sign-in";
import { catalogEntry, storeApp } from "../apps/catalog/catalog";
import { useAdding } from "../apps/catalog/use-adding";
import { useStore } from "../apps/catalog/use-store";
import type { Shown } from "../apps/catalog/explore-info";
import { ErrorBoundary } from "../components/error-boundary";
import { Loads } from "../components/skeleton-reveal";
import { ExploreMenu } from "../apps/catalog/explore-menu";
import { ConfirmDialog } from "../components/home-sheets";
import { BesidePage } from "../shell/panels/page-panels";
import { NARROW } from "../components/panels";
import { STORE_PATH } from "../shell/tabs/tab-ids";
import { useKept } from "../platform/storage/use-kept";
import { shown } from "../platform/telemetry/timing-watch";
import { onThemeChanged, setTheme, shellScheme } from "../lib/theme";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { CLOUD_NAME } from "../lib/live-workers/model";

const loadInfo = () => import("../apps/catalog/explore-info");
const ExploreInfo = lazy(() => loadInfo().then((m) => ({ default: m.ExploreInfo })));

export function Explore() {
  const { pathname: path } = useLocation();
  useEffect(() => shown(path), [path]);
  const navigate = useNavigate();
  const fromLink = useNavigationType() === "PUSH";
  const { status } = useAccount();
  const member = status === "signed-in";
  const { named, signInLabel } = useCloudSignIn();
  const { adding, add } = useAdding();
  const store = useStore(add);
  const toHome = async (app: App) => {
    const at = window.location.href;
    const added = await add(app, async () => {
      const { id } = copyOf(await listApps(), app.did) ?? (await storeApp(catalogEntry(FOR_GUESTS.find((e) => e.id === app.did)!)!));
      // Theirs from now on, also when a link had brought it here; and back on Home, where they had hidden it.
      await addedByPerson(id);
      await showOnHome([id]);
    });
    // Not over a person who went elsewhere meanwhile.
    if (added && window.location.href === at) navigate("/");
  };
  /** The app whose + someone signed out pressed: it says why it leaves for sign-in, before it does. */
  const [wanted, setWanted] = useState<App>();
  /** The app whose menu is up, and the button it is under. */
  const [menu, setMenu] = useState<{ app: App; button: HTMLElement }>();
  /** The app whose info is beside the page, and the page it was opened on. It stays drawn while it leaves, and a reload finds it open, but for a phone's sheet. */
  const [kept, setKept] = useKept<(Shown & { path: string }) | null>("alto:explore-app", null);
  const [info, setInfo] = useState(() => (matchMedia(NARROW).matches ? null : kept));
  const [open, setOpen] = useState(!!info);
  const show = (to: Shown) => {
    const next = { ...to, path };
    setInfo(next);
    setKept(next);
    setOpen(true);
  };
  const close = () => (setOpen(false), setKept(null));
  const opened = open && info?.path === path;
  const dark = useSyncExternalStore(onThemeChanged, shellScheme) === "dark";
  // Each of them starts at its top, but at a heading its link names, or on the way back where it was left: the shell's page is what scrolls. Drawn for its tab's picture (shell/tabs/live-tab.tsx) it is in no page.
  const root = useRef<HTMLDivElement>(null);
  const places = useRef<Places>(null);
  useLayoutEffect(() => {
    const main = root.current?.closest(".main");
    if (!main) return;
    const kept = (places.current = keepPlaces({ key: "alto:explore-places", page: () => location.pathname, scroller: main }));
    return () => {
      places.current = null;
      kept.stop();
    };
  }, []);
  useEffect(() => void (places.current?.goToPlace() || location.hash || root.current?.closest(".main")?.scrollTo(0, 0)), [path]);
  return (
    // The shell's .main scrolls. self-start lets the page grow past the viewport so its background reaches the footer.
    // Mirror the shell's top and bottom padding so the background also covers the header and the phone's safe area.
    <>
      {/* Until it is known which apps are here, each has a +. The docs and the texts list none. */}
      {path === STORE_PATH && (status === "loading" || store?.coming) && <Loads />}
      <div
        ref={root}
        className="explore-page flex-1 self-start min-w-0 box-content! min-h-full! overflow-visible! -mt-[var(--header-h)]! pt-[var(--header-h)]! -mb-[var(--safe-bottom)]! pb-[var(--safe-bottom)]!"
        data-ds-root
        data-theme={dark ? "dark" : "light"}
      >
        <PlacesHere value={places}>
          <LandingPage shell={{ path, fromLink, member, dark, setDark: (on) => setTheme(on ? "dark" : "light"), go: (to, replace) => void navigate(to, { replace }), toHome: (app) => void toHome(app), adding, needsAccount: setWanted, store, menu: store && { open: menu?.app.did, show: (app, button) => setMenu({ app, button }) }, detailed: opened ? info.did : undefined, details: (app) => show({ did: app.did, app }) }} />
        </PlacesHere>
      </div>
      <BesidePage name="explore-app" title="Info" label={info?.app?.name ?? "App"} open={opened} onClose={close} onOpen={() => info && show(info)}>
        {info && (
          <ErrorBoundary resetOn={info.did} fallback={() => <p className="m-0 py-1 px-4 text-ui leading-ui text-kit-ink-2">Couldn't open this app's info. Reload to try again.</p>}>
            <Suspense>
              <ExploreInfo shown={info} add={(app) => (store ? store.add(app) : GUEST_APPS.has(app.did) ? void toHome(app) : setWanted(app))} adding={adding} onShow={show} />
            </Suspense>
          </ErrorBoundary>
        )}
      </BesidePage>
      {store && <ExploreMenu app={menu && store.copy(menu.app)} anchor={menu?.button} onClose={() => setMenu(undefined)} showInfo={() => menu && show({ did: menu.app.did, app: menu.app })} />}
      {wanted && (
        // Out of the page above, whose own styles would restyle it.
        <ConfirmDialog title={`Add ${wanted.name}`} text={named ? `Adding ${wanted.name} takes an ${CLOUD_NAME} account.` : `Adding ${wanted.name} takes an account. Sign in or create one.`} action={signInLabel} harmless onClose={() => setWanted(undefined)} onConfirm={() => signIn("/explore")} />
      )}
    </>
  );
}
