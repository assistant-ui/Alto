// Explore, the app: the store's list, an app's info in Alto's panel beside it (in a sheet of its own where Alto has none) and its menu, in the landing page's own parts. Search is Alto's.
// The list is there at once from this build, then as alto-os.com has it now. Adding is
// Alto's: this app names the one the person pressed, and hears which of its list they have.
import { StrictMode, useEffect, useMemo, useState, type MouseEvent } from "react";
import { createRoot } from "react-dom/client";
import { alto, CloudError } from "@alto-os/sdk";
import { errorText } from "alto-ui/error-text";
import { keepScroll } from "alto-ui/places";
import { KindIcon } from "alto-ui/kit/file-kind";
import built from "virtual:store-apps";
import "../../../workers/dashboard/explore/ds/tokens.css";
import "../../../workers/dashboard/explore/ds/bundle.css";
import "../../../workers/dashboard/explore/explore.css";
import "../../../workers/dashboard/explore/dark.css";
import "./app.css";
import { goTo, inAlto, moreRows, onShown, showInfo, showMenu, stopped, toolsOf, type Shown } from "./shell";
import { AppDetails, AppSheet, type App } from "../../../workers/dashboard/explore/app-details";
import { Apps } from "../../../workers/dashboard/explore/apps";
import { PictureOf } from "../../../workers/dashboard/explore/app-icon";
import { Button } from "../../../workers/dashboard/explore/ds";
import { plainPress } from "../../../workers/dashboard/explore/doc-list";
import { LANGUAGES, detected } from "../../../workers/dashboard/explore/strings";
import { usePictureOf } from "../../../workers/dashboard/src/components/icon-set";
import { STORE_NAME } from "../../../workers/dashboard/src/name";

const ALTO = "https://alto-os.com";
const LIST = `${ALTO}/explore/list.json`;
/** A page of Alto's: a plain press goes there in Alto's window. Any other, and one that Alto doesn't take, opens a tab of the browser. */
const link = (path: string) => ({
  href: ALTO + path,
  target: "_blank",
  onClick: async (e: MouseEvent) => {
    if (!plainPress(e) || !inAlto()) return;
    e.preventDefault();
    if (!(await goTo(path))) await alto.openExternal(ALTO + path);
  },
}) as const;
const CATALOG = { href: `${ALTO}/apps/catalog.json`, icon: <KindIcon path="catalog.json" /> };
const words = LANGUAGES.find((l) => l.code === detected)!.strings;

function Explore() {
  const [list, setList] = useState<App[]>(built);
  /** The categories' names that came with the list: it may have ones this build doesn't know. */
  const [categories, setCategories] = useState(words.categories);
  const t = useMemo(() => ({ ...words, categories }), [categories]);
  /** What Alto adds to it for this person. Undefined: not told, as before this app is their store. */
  const [more, setMore] = useState<App[]>();
  const [catalog, setCatalog] = useState(false);
  const apps = useMemo(() => [...list, ...(more ?? []).filter((m) => !list.some((a) => a.did === m.did))], [list, more]);
  const [here, setHere] = useState<ReadonlySet<string>>(new Set());
  /** The apps Alto is reading or asking about now, by their DIDs. */
  const [asking, setAsking] = useState<string[]>([]);
  const [detail, setDetail] = useState<App>();
  const [detailed, setDetailed] = useState(false);
  const [problem, setProblem] = useState<{ did: string; text: string; settings?: true }>();
  useEffect(() => {
    // Without it, the list this build came with stands.
    void fetch(LIST)
      .then((res) => (res.ok ? (res.json() as Promise<{ apps?: App[]; categories?: Record<string, typeof categories> }>) : undefined))
      .then((read) => {
        if (!read?.apps?.length) return;
        setList(read.apps);
        setCategories(read.categories?.[detected] ?? words.categories);
      }, () => {});
  }, []);
  // Picked as the store while it was open: asked again when the person is back in it.
  const [turn, setTurn] = useState(0);
  const told = !!more;
  useEffect(() => {
    if (told) return;
    void moreRows().then((told) => told && (setMore(told.apps), setCatalog(told.catalog)));
    const back = () => setTurn((n) => n + 1);
    addEventListener("focus", back);
    return () => removeEventListener("focus", back);
  }, [told, turn]);
  useEffect(() => alto.onInstalled(apps.map((a) => a.did), (dids) => setHere(new Set(dids))), [apps]);

  const add = (app: App) => {
    if (asking.includes(app.did)) return;
    setProblem(undefined);
    setAsking((dids) => [...dids, app.did]);
    alto
      .install(app.did)
      .catch((e: unknown) => {
        const code = e instanceof CloudError ? e.code : undefined;
        if (code === "not-store") setProblem({ did: app.did, text: `Pick ${STORE_NAME} as your store in Settings, under Roles, to add apps from here.`, settings: true });
        else if (code !== "declined") setProblem({ did: app.did, text: errorText(e) });
      })
      .finally(() => setAsking((dids) => dids.filter((d) => d !== app.did)));
  };
  /** Whose info Alto has beside this page, and whose menu is up. */
  const [shown, setShown] = useState<Shown>({});
  useEffect(() => onShown(setShown), []);
  // A reload comes back to where it was read, as on Alto's own page.
  useEffect(() => keepScroll("explore"), []);
  /** In Alto's panel, or this app's own sheet where Alto has none for it. */
  const show = async (app: App) => {
    if (await showInfo(app)) return;
    setDetail(app);
    setDetailed(true);
  };
  const added = (app: App) => here.has(app.did);
  const adding = (app: App) => asking.includes(app.did);
  const alert = problem && (
    <p className="explore-problem" role="alert">
      {problem.text}
      {problem.settings && (
        <Button variant="outline" size="sm" onClick={() => void alto.openSettings()}>
          Settings
        </Button>
      )}
    </p>
  );
  /** The sheet is modal, over the page: what went wrong with its app is said in it. */
  const inSheet = detailed && problem?.did === detail?.did;
  return (
    <main className="ex-main">
      {!inSheet && alert}
      <Apps apps={apps} t={t} lang={detected} open={add} onDetails={(app) => void show(app)} beside={{ open: shown.did }} {...(told && { menu: { open: shown.menu, show: (app, button) => void showMenu(app, button).then((up) => up || add(app)) } })} {...(catalog && { catalog: CATALOG })} link={link} added={added} adding={adding} />
      <AppSheet open={detailed} onClose={() => { if (inSheet) setProblem(undefined); setDetailed(false); }} t={t}>
        {inSheet && alert}
        {detail && <AppDetails app={detail} t={t} added={added(detail)} adding={adding(detail)} add={() => add(detail)} tools={toolsOf} />}
      </AppSheet>
    </main>
  );
}

/** Alto's apps in its own set of icons, as Alto draws them. */
const Pictured = () => (
  <PictureOf value={usePictureOf()}>
    <Explore />
  </PictureOf>
);

const dark = matchMedia("(prefers-color-scheme: dark)");
const paint = () => (document.documentElement.dataset.theme = dark.matches ? "dark" : "light");
paint();
dark.addEventListener("change", paint);
document.documentElement.lang = detected;
const onUncaughtError = (error: unknown) => {
  reportError(error);
  stopped();
};
createRoot(document.getElementById("root")!, { onUncaughtError }).render(
  <StrictMode>
    <Pictured />
  </StrictMode>,
);
