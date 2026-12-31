import { useContext, useEffect, useLayoutEffect, useMemo, useState, type MouseEvent } from "react";
import docs from "virtual:docs";
import { OpeningDoc } from "./first-doc";
import { FreshDocLink } from "./fresh-doc-link";
import legal from "virtual:legal";
import { Button, Footer, Icon, IconSwap, NavBar } from "./ds";
import type { App } from "./app-details";
import { AppIcon } from "./app-icon";
import type { AppMenu, Catalog } from "./apps";
import { readArticle } from "./doc-content";
import { download, loadReader, useDownload, type Download } from "./reader-load";
import { docIcon, docName, docPath, plainPress, toHeading, type Doc } from "./doc-list";
import { AltoForMac } from "./alto-for-mac";
import { MAC_TITLE } from "./mac-words";
import { keywordsFor } from "./doc-terms";
import type { Found } from "./search-preview";
import { docAt, isLegal, pageAt } from "./pages";
import { LANGUAGES, choose, chosen, detected, setTheme, theme } from "./strings";
import { Pictured, PlacesHere } from "./places";
import { leave, signIn } from "../src/account/sign-in/sign-in";
import { FOR_GUESTS } from "../src/apps/catalog/public-apps";
import { isGuestApp } from "../src/lib/guest";
import { ErrorBoundary } from "../src/components/error-boundary";
import { SOURCE, STORE_NAME } from "../src/name";
import { isStaleChunk } from "../src/platform/browser/chunk-retry";
import { CHUNK_FAILED } from "../src/platform/browser/stale-chunks";

/** Load the reader and just this chapter together. The sidebar works even while the article is on its way. */
function Reader({ label, doc, missing, go, focusOnOpen }: { label: string; doc?: Doc; missing: boolean; go: (path: string) => void; focusOnOpen: boolean }) {
  const [tries, setTries] = useState(0);
  // The error boundary remounts Reader for a retry or a new visit.
  const [code] = useState(loadReader);
  const Docs = useDownload(code)?.default;
  const article = useMemo(() => doc && {
    doc,
    chapter: readArticle(doc),
    retry: () => setTries(tries + 1),
  }, [doc, tries]);
  // What loads is beside the words, not around them: a screen reader holds back what is in a busy element.
  if (!Docs) return <OpeningDoc><div className="ex-explore" role="status">{label}<span aria-busy="true" /></div></OpeningDoc>;
  return <Docs article={article} missing={missing} go={go} focusOnOpen={focusOnOpen} />;
}

/** The docs were Explore's until Dec 2026, at #docs and #docs/<slug>: links to them go on to their own pages. */
export const docsLink = () => /^#docs(?:\/[\w-]+)?$/.exec(location.hash)?.[0].replace("#", "/");

const guideRow = (d: Doc) => ({
  id: `doc-${d.slug}`,
  label: docName(d),
  keywords: [d.summary, ...d.headings.map((h) => h.title), ...keywordsFor(d.slug)],
  media: <Icon name={docIcon(d)} size={20} />,
});
const guides = docs.filter((d) => d.category !== "examples").map(guideRow);
const examples = docs.filter((d) => d.category === "examples").map(guideRow);

/** Home. */
const HOME = "/";

/**
 * As a page of Alto's shell, which has the bar, who is signed in and the theme: no bar of its
 * own, and its links go to the shell's pages without a page load.
 */
interface ShellPage {
  /** Its address, one of its own pages'. */
  path: string;
  /** Whether the reader was opened by an in-app navigation. The shell remounts this page on leaving Explore. */
  fromLink: boolean;
  dark: boolean;
  setDark: (dark: boolean) => void;
  /** To a page of the shell; `replace`: in this one's place. */
  go: (path: string, replace?: boolean) => void;
}

/** The store's controls are only available on its own page in the shell. */
export interface InShell {
  member: boolean;
  /** Known to be signed out. */
  guest: boolean;
  /** Signed out: adds one of the apps a guest may have, puts it on Home and goes there. */
  toHome: (app: App) => void;
  /** An app is being added now: its button waits. */
  adding: (app: App) => boolean;
  /** What an app's row opens: its info, beside the page. */
  details: (app: App) => void;
  /** The DID of the app whose info is open. */
  detailed?: string;
  /** Signed out, says that adding this one takes an account, with Sign in. */
  needsAccount: (app: App) => void;
  /**
   * Signed in: whether an app is one of the person's already, and what its button does: adds it, or opens the one that is
   * here. `more`: what is listed for this person and not for everyone, among the rest. `catalog`: where the list is as
   * data, once it was read.
   */
  store?: { more: App[]; catalog?: Catalog; has: (app: App) => boolean; add: (app: App) => void; open: (app: App) => void };
  /** Signed in: the menu of an app that is the person's. */
  menu?: AppMenu;
}

/** The apps that work signed out. */
export const GUEST_APPS = new Set<string>(FOR_GUESTS.map((a) => a.id));

// A failed directory download should leave the rest of the page and its links usable.
async function fetchDirectory() {
  try {
    return await import("./directory");
  } catch (error) {
    if (!isStaleChunk(error)) throw error;
    return null;
  }
}

// Back can draw the list at once. A failed visit keeps its error, but the next visit tries again.
let directoryCode: Download<typeof import("./directory") | null> | undefined;
function loadDirectory() {
  const result = directoryCode?.result;
  if (!directoryCode || (result && ("error" in result || result.value === null))) directoryCode = download(fetchDirectory());
  return directoryCode;
}

export function Explore({ shell, catalog }: { shell?: ShellPage; catalog?: InShell }) {
  // Keep the full address. Two search results may lead to different headings on the same page.
  const [ownLocation, setOwnLocation] = useState(() => new URL(location.href));
  const path = shell ? shell.path : ownLocation.pathname;
  const page = pageAt(path) ?? "explore";
  // Standalone pages other than docs have an app search in their bar.
  const needsApps = page === "explore" || (!shell && page !== "docs");
  const appCode = useMemo(() => needsApps ? loadDirectory() : undefined, [needsApps]);
  const directory = useDownload(appCode);
  const more = catalog?.store?.more;
  /** Every app listed here. */
  const apps = useMemo(() => [...(directory?.storeApps ?? []), ...(more ?? [])], [directory, more]);
  /** What search finds, by the id of its row in the dialog. */
  const found = useMemo(() => new Map<string, Found>([...apps.map((app, i) => [`app-${i}`, { app }] as const), ...docs.map((doc) => [`doc-${doc.slug}`, { doc }] as const)]), [apps]);
  const go = (path: string) => (shell ? shell.go(path) : leave(path));
  const places = useContext(PlacesHere);
  const pictured = useContext(Pictured);
  /**
   * Home for a member (the shell's page alone has one), else sign-in, which comes back to Home. The sign-in drops a
   * #fragment (a link's key), so it is kept for the shell to put back as it starts.
   */
  function open(app?: App) {
    // In the shell, signed in: the app is added right here, and one that is here opens.
    if (app && catalog?.store) return catalog.store.has(app) ? catalog.store.open(app) : catalog.store.add(app);
    // Canvas, Stickies and Browse work signed out: their Add puts them on Home, with no sign-in.
    if (app && GUEST_APPS.has(app.did)) return catalog ? catalog.toHome(app) : go(HOME);
    if (catalog?.member) return go(HOME);
    if (app && catalog) return catalog.needsAccount(app);
    signIn(HOME + location.hash);
  }
  const [lang, setLang] = useState(() => chosen() ?? detected);
  /** The app whose details the sheet has, on the landing page: the last one pressed, so it stays drawn while the sheet closes. */
  const [detail, setDetail] = useState<App>();
  const [detailed, setDetailed] = useState(false);
  const showDetails = (app: App) => (catalog ? catalog.details(app) : (setDetail(app), setDetailed(true)));
  const closeDetails = () => setDetailed(false);
  /** Whether an app is the person's already, which only the shell knows: its button is a tick, and opens it. */
  const added = (app: App) => catalog?.store?.has(app) === true;
  const adding = (app: App) => catalog?.adding(app) === true;
  /** Whether an app's row says that a guest can make something in it. */
  const noAccount = (app: App) => (!catalog || catalog.guest) && isGuestApp(app.did);
  const [ownDark, setDark] = useState(() => !shell && theme() === "dark");
  const dark = shell ? shell.dark : ownDark;
  const doc = docs.find((d) => d.slug === docAt(path));
  // An article selected in Explore should get focus on arrival. Leave a direct visit alone.
  const [focusOnOpen, setFocusOnOpen] = useState(false);
  /** To another of them, without a page load. */
  const turnTo = (to: string, replace = false) => {
    const state = places.current?.leavePlace() ?? null;
    if (!shell && page !== "docs") setFocusOnOpen(!replace && pageAt(to) === "docs");
    // When only the anchor changes the reader stays mounted. Other anchors are handled by the new page.
    if (to.includes("#") && to.split("#")[0] === path) toHeading(to.slice(to.indexOf("#")));
    if (shell) return shell.go(to, replace);
    try {
      history[replace ? "replaceState" : "pushState"](state, "", to);
    } catch {
      // Safari takes 100 of these in 10 seconds. A page load is always open.
      return location.assign(to);
    }
    setOwnLocation(new URL(location.href));
    if (!location.hash) scrollTo({ top: 0, behavior: "instant" });
  };
  // The shell restores on navigation. If the list arrives later, only then is either page tall enough.
  const restore = page === "explore" ? !!directory : !shell;
  useLayoutEffect(() => {
    if (restore) places.current?.goToPlace();
  }, [path, restore, places]);
  useEffect(() => {
    const linked = !pictured && page === "explore" && docsLink();
    if (linked) turnTo(linked, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  useEffect(() => {
    const back = () => setOwnLocation(new URL(location.href));
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  /** A link to one of them, shown without a page load. */
  const link = (to: string, name: string) => ({
    label: name,
    href: to,
    current: page === pageAt(to),
    onClick: (e: MouseEvent) => {
      if (!plainPress(e)) return;
      e.preventDefault();
      turnTo(to);
    },
  });
  /** The same, for a link with words of its own. Chat is behind sign-in, which only the shell's page can say. */
  const linkTo = (to: string) => ({
    href: to,
    onClick: to === "/chat" && !shell ? (e: MouseEvent) => plainPress(e) && (e.preventDefault(), signIn(to)) : link(to, "").onClick,
  });
  const t = LANGUAGES.find((l) => l.code === lang)!.strings;
  // The bar's Log in, and Create, which goes to Chat through sign-in.
  const logIn = (
    <Button key="in" variant="outline" size="lg" onClick={() => open()}>
      {t.logIn}
    </Button>
  );
  const create = (
    <Button key="create" variant="primary" size="lg" onClick={() => signIn("/chat")}>
      {t.create}
    </Button>
  );
  // The document's language is the shell's to say.
  useEffect(() => {
    if (!shell) document.documentElement.lang = lang;
  }, [lang, shell]);
  useEffect(() => {
    if (pictured) return;
    document.title = isLegal(page) ? `${legal[page].title} · Alto` : page === "docs" ? `${doc?.title ?? t.docs} · Alto` : page === "mac" ? `${MAC_TITLE} · Alto` : "Alto";
    // The shell's other pages don't name the tab.
    return () => void (document.title = "Alto");
  }, [pictured, page, doc, t]);
  const search = {
    label: t.searchAlto,
    placeholder: t.searchAlto,
    emptyLabel: t.noMatch,
    groups: [
      { label: t.apps, items: apps.map((app, i) => ({ id: `app-${i}`, label: app.name, keywords: [app.description, app.finds ?? ""], media: <AppIcon did={app.did} name={app.name} {...(app.icon && { icon: app.icon })} size={20} /> })) },
      { label: t.docs, items: guides },
      { label: t.docExamples, items: examples },
    ],
    // Beside the list: the result the pointer or the arrow keys are on.
    preview: (item: { id?: string }) => {
      const at = found.get(item.id!);
      return at && directory ? <directory.SearchPreview found={at} t={t} /> : null;
    },
    onSelect: (item: { id?: string }) => {
      const at = found.get(item.id!);
      if (!at) return;
      if ("doc" in at) turnTo(docPath(at.doc));
      else showDetails(at.app);
    },
  };
  // The page's own element in the shell, where <main> is the shell's.
  const Main = shell ? "div" : "main";
  return (
    <>
      {/* The shell has its own bar, with its own search. */}
      {!shell && (
      <NavBar
        brand={
          <>
            {/* Alto's face, its mark (/icons/icon.svg), in the name's ink with the ground for eyes, so it turns with the theme. */}
            <svg viewBox="0 0 40 40" width="24" height="24" aria-hidden>
              <circle cx="20" cy="20" r="20" fill="currentColor" />
              <g fill="var(--ground)">
                <circle cx="15.2" cy="17.5" r="3" />
                <circle cx="24.8" cy="17.5" r="3" />
              </g>
            </svg>
            Alto
          </>
        }
        brandHref="/explore"
        links={[link("/explore", STORE_NAME), link("/docs", t.docs)]}
        sticky
        search={directory ? search : undefined}
        actions={[logIn, create]}
        sheetActions={[create, logIn]}
      />
      )}
      <Main className="ex-main">
        {directory === null && (
          <div className="ex-explore ex-failed" role="alert">
            <p>{CHUNK_FAILED}</p>
            <Button variant="outline" size="lg" onClick={() => location.reload()}>{t.reload}</Button>
          </div>
        )}
        {page === "explore" ? (
          directory ? (
            <directory.Apps apps={apps} t={t} lang={lang} open={open} onDetails={showDetails} beside={catalog && { open: catalog.detailed }} added={added} adding={adding} noAccount={noAccount} menu={catalog?.menu} catalog={catalog?.store?.catalog} link={linkTo} />
          ) : directory === undefined && <div className="ex-explore" role="status">{STORE_NAME}<span aria-busy="true" /></div>
        ) : page === "docs" ? (
          <ErrorBoundary
            resetOn={path}
            fallback={(_, reset) => (
              <div className="ex-explore ex-failed" role="alert">
                <p>{t.docsFailed}</p>
                {shell ? (
                  <>
                    <Button variant="outline" size="lg" onClick={reset}>{t.tryAgain}</Button>
                    <FreshDocLink doc={doc}>{t.openDocsTab}</FreshDocLink>
                  </>
                ) : (
                  <Button variant="outline" size="lg" onClick={() => location.reload()}>
                    {t.reload}
                  </Button>
                )}
              </div>
            )}
          >
            <Reader label={doc?.title ?? t.docs} doc={doc} missing={!doc && !!docAt(path)} go={turnTo} focusOnOpen={shell?.fromLink ?? focusOnOpen} />
          </ErrorBoundary>
        ) : isLegal(page) ? (
          // In English in every language: the one text there is.
          <article className="ex-prose ex-legal" lang="en" dangerouslySetInnerHTML={{ __html: legal[page].html }} />
        ) : page === "mac" ? (
          <AltoForMac dark={dark} />
        ) : null}
        {!shell && directory && (
          <directory.AppSheet open={detailed} onClose={closeDetails} t={t}>
            {detail && <directory.AppDetails app={detail} t={t} added={false} adding={false} add={() => open(detail)} />}
          </directory.AppSheet>
        )}
      </Main>
      {/* The shell's Explore ends with its apps: the docs are in its sidebar, and the policy, the terms, GitHub and the theme in the account's menu. */}
      {!(shell && page === "explore") && (
      <Footer
        note={
          <>
            <a href="https://www.agentbase.dev/">© {new Date().getFullYear()} AgentbaseAI Inc.</a>
            <a href="/docs" onClick={link("/docs", t.docs).onClick}>
              {t.docs}
            </a>
            <a href="/privacy" onClick={shell && link("/privacy", t.privacy).onClick}>
              {t.privacy}
            </a>
            <a href="/terms" onClick={shell && link("/terms", t.terms).onClick}>
              {t.terms}
            </a>
            <a href={SOURCE}>GitHub</a>
          </>
        }
        cookies={{
          label: t.cookies,
          title: t.cookieTitle,
          description: t.cookieIntro,
          doneLabel: t.done,
          categories: [{ id: "necessary", label: t.necessary, description: t.necessaryText, required: true }],
        }}
        language={{
          options: LANGUAGES.map((l) => ({ code: l.code, label: l.name, english: l.english })),
          value: lang,
          onChange: (code) => {
            choose(code);
            setLang(code);
          },
          autoDetected: lang === detected,
          label: t.language,
          searchPlaceholder: t.search,
        }}
      >
        <button
          type="button"
          className="hs-footer-ctl ex-theme"
          aria-label={dark ? t.light : t.dark}
          onClick={() => {
            if (shell) return shell.setDark(!dark);
            setTheme(dark ? "light" : "dark");
            setDark(!dark);
          }}
        >
          <IconSwap name={dark ? "sun-03" : "moon-02"} />
        </button>
      </Footer>
      )}
    </>
  );
}
