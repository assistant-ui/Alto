import { lazy, Suspense, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { copyOf } from "../../app-moves";
import { GUEST_APPS } from "../../explore/explore";
import { PictureOf } from "../../explore/app-icon";
import { ExplorePage } from "./explore-page";
import type { App } from "../../explore/app-details";
import { listApps } from "../apps/records/store";
import { showOnHome } from "../shell/home/actions";
import { useAccount } from "../account/session";
import { addedByPerson } from "../runtime/permissions/first-open";
import { FOR_GUESTS } from "../apps/catalog/public-apps";
import { signIn } from "../account/sign-in/sign-in";
import { catalogEntry, storeApp } from "../apps/catalog/catalog";
import { useAdding } from "../apps/catalog/use-adding";
import { useStore } from "../apps/catalog/use-store";
import type { Shown } from "../apps/catalog/explore-info";
import { usePictureOf } from "../components/icon-set";
import { ErrorBoundary } from "../components/error-boundary";
import { Loads } from "../components/skeleton-reveal";
import { ExploreMenu } from "../apps/catalog/explore-menu";
import { ConfirmDialog } from "../components/home-sheets";
import { BesidePage } from "../shell/panels/page-panels";
import { NARROW } from "../components/under-panel";
import { stillHere } from "../shell/tabs/navigation/still-here";
import { STORE_PATH } from "../shell/tabs/tab-ids";
import { useKept } from "../platform/storage/use-kept";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { CLOUD_NAME } from "../../../../packages/protocol/src/live-workers";

const loadInfo = () => import("../apps/catalog/explore-info");
const ExploreInfo = lazy(() => loadInfo().then((m) => ({ default: m.ExploreInfo })));

export function Explore() {
  const { pathname: path } = useLocation();
  const navigate = useNavigate();
  const { status } = useAccount();
  const member = status === "signed-in";
  const { named, signInLabel } = useCloudSignIn();
  const { adding, add } = useAdding();
  const pictureOf = usePictureOf();
  const store = useStore(add);
  const toHome = async (app: App) => {
    const still = stillHere();
    const added = await add(app, async () => {
      const { id } = copyOf(await listApps(), app.did) ?? (await storeApp(catalogEntry(FOR_GUESTS.find((e) => e.id === app.did)!)!));
      // Theirs from now on, also when a link had brought it here; and back on Home, where they had hidden it.
      await addedByPerson(id);
      await showOnHome([id]);
    });
    // Not over a person who went elsewhere meanwhile.
    if (added && still()) navigate("/");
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
  return (
    <>
      {/* Until it is known which apps are here, each has a +. The docs and the texts list none. */}
      {path === STORE_PATH && (status === "loading" || store?.coming) && <Loads />}
      <PictureOf value={pictureOf}>
        <ExplorePage catalog={{ member, guest: status === "signed-out", toHome: (app) => void toHome(app), adding, needsAccount: setWanted, store, menu: store && { open: menu?.app.did, show: (app, button) => setMenu({ app, button }) }, detailed: opened ? info.did : undefined, details: (app) => show({ did: app.did, app }) }} />
      </PictureOf>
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
