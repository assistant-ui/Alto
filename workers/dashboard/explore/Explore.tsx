import { useEffect, useMemo, useState, type MouseEvent } from "react";
import docs from "virtual:docs";
import legal from "virtual:legal";
import storeApps from "virtual:store-apps";
import { Button, Footer, Icon, IconButton, IconSwap, NavBar, SearchDialog } from "./ds";
import { AppDetails, AppSheet, type App, type Tool } from "./AppDetails";
import { AppIcon } from "./AppIcon";
import { Apps } from "./Apps";
import { demoPath, demos } from "./Demos";
import { DocPage, Docs, docIcon, docName, docPath, plainPress, toHeading } from "./Docs";
import { AltoForMac } from "./AltoForMac";
import { MAC_TITLE } from "./mac-words";
import { SearchPreview, type Found } from "./SearchPreview";
import { docAt, isLegal, pageAt, type PAGES } from "./pages";
import { LANGUAGES, choose, chosen, detected, setTheme, theme } from "./strings";
import { leave, signIn } from "../src/lib/sign-in";
import { FOR_GUESTS } from "../src/lib/public-apps";
import { SOURCE, SOURCE_OPEN, STORE_NAME } from "../src/name";

/** The docs were Explore's until Dec 2026, at #docs and #docs/<slug>: links to them go on to their own pages. */
const docsLink = () => /^#docs(?:\/[\w-]+)?$/.exec(location.hash)?.[0].replace("#", "/");

/** Home. */
const HOME = "/";

/**
 * As a page of Alto's shell (../src/pages/Explore.tsx), which has the bar, who is signed in and the theme: no bar of its
 * own, and its links go to the shell's pages without a page load.
 */
export interface InShell {
  /** Its address, one of its own pages' (pages.ts). */
  path: string;
  member: boolean;
  dark: boolean;
  setDark: (dark: boolean) => void;
  /** To a page of the shell; `replace`: in this one's place. */
  go: (path: string, replace?: boolean) => void;
  /** Goes Home, with one of the apps Home has for everyone back on it if it was taken off. */
  toHome: (app: App) => void;
  /** Signed out, says that adding this one takes an account, with Sign in. */
  needsAccount: (app: App) => void;
  /**
   * Signed in: whether an app is one of the person's already, and what its button does: adds it, or opens the one that is
   * here. `more`: what is listed for this person and not for everyone, among the rest. `catalog`: where the list is as
   * data, once it was read. `tools`: what an app's files serve agents, for its details; null for one that says none.
   */
  store?: { more: App[]; catalog?: string; has: (app: App) => boolean; /** It is being added now: its button waits. */ adding: (app: App) => boolean; add: (app: App) => void; open: (app: App) => void; tools: (app: App) => Promise<Tool[] | null> };
}

/** The apps that work signed out (src/lib/public-apps.ts). */
const GUEST_APPS = new Set<string>(FOR_GUESTS.map((a) => a.id));

export function Explore({ shell }: { shell?: InShell }) {
  const more = shell?.store?.more;
  /** Every app listed here. */
  const apps = useMemo(() => [...storeApps, ...(more ?? [])], [more]);
  /** What search finds, by the id of its row in the dialog. */
  const found = useMemo(() => new Map<string, Found>([...apps.map((app, i) => [`app-${i}`, { app }] as const), ...docs.map((doc) => [`doc-${doc.slug}`, { doc }] as const), ...demos.map((demo) => [`demo-${demo.slug}`, { demo }] as const)]), [apps]);
  const go = (path: string) => (shell ? shell.go(path) : leave(path));
  /**
   * Home for a member (the shell's page alone has one), else sign-in, which comes back to Home. The sign-in drops a
   * #fragment (a link's key), so it is kept for the shell to put back as it starts (src/lib/sign-in.ts).
   */
  function open(app?: App) {
    // In the shell, signed in: the app is added right here, and one that is here opens.
    if (app && shell?.store) return shell.store.has(app) ? shell.store.open(app) : shell.store.add(app);
    // Canvas, Stickies and Browse work signed out, on Home as a guest's: their Add goes there, not to sign-in.
    if (app && GUEST_APPS.has(app.did)) return shell ? shell.toHome(app) : go(HOME);
    if (shell?.member) return go(HOME);
    if (app && shell) return shell.needsAccount(app);
    signIn(HOME + location.hash);
  }
  const [lang, setLang] = useState(() => chosen() ?? detected);
  /** The app whose details the sheet has: the last one pressed, so it stays drawn while the sheet closes. */
  const [detail, setDetail] = useState<App>();
  const [detailed, setDetailed] = useState(false);
  const showDetails = (app: App) => (setDetail(app), setDetailed(true));
  const closeDetails = () => setDetailed(false);
  /** Whether an app is the person's already, which only the shell knows: its button is a tick, and opens it. */
  const added = (app: App) => shell?.store?.has(app) === true;
  const adding = (app: App) => shell?.store?.adding(app) === true;
  const [ownDark, setDark] = useState(() => !shell && theme() === "dark");
  const dark = shell ? shell.dark : ownDark;
  // The shell's page has no bar: its search opens from a button beside its title.
  const [finding, setFinding] = useState(false);
  // Which of the page's own pages this is (pages.ts), and which page of the docs.
  const [ownPath, setPath] = useState(location.pathname);
  const path = shell ? shell.path : ownPath;
  const page = pageAt(path) ?? "explore";
  const doc = docs.find((d) => d.slug === docAt(path));
  /** To another of them, without a page load. */
  const turnTo = (to: string, replace = false) => {
    // Already on that page, it is drawn; else the page goes there once it is.
    if (to.includes("#")) toHeading(to.slice(to.indexOf("#")));
    if (shell) return shell.go(to, replace);
    history[replace ? "replaceState" : "pushState"](null, "", to);
    setPath(location.pathname);
    if (!location.hash) scrollTo(0, 0);
  };
  useEffect(() => {
    const linked = page === "explore" && docsLink();
    if (linked) turnTo(linked, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);
  useEffect(() => {
    const back = () => setPath(location.pathname);
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  /** A link to one of them, shown without a page load. */
  const link = (to: keyof typeof PAGES, name: string) => ({
    label: name,
    href: to,
    current: page === pageAt(to),
    onClick: (e: MouseEvent) => {
      if (!plainPress(e)) return;
      e.preventDefault();
      turnTo(to);
    },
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
    document.title = isLegal(page) ? `${legal[page].title} · Alto` : page === "docs" ? `${doc?.title ?? t.docs} · Alto` : page === "mac" ? `${MAC_TITLE} · Alto` : "Alto";
    // The shell's other pages don't name the tab.
    return () => void (document.title = "Alto");
  }, [page, doc, t]);
  const search = {
    label: t.searchAlto,
    placeholder: t.searchAlto,
    emptyLabel: t.noMatch,
    groups: [
      { label: t.apps, items: apps.map((app, i) => ({ id: `app-${i}`, label: app.name, keywords: [app.description, app.finds ?? ""], media: <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={20} /> })) },
      { label: t.docs, items: docs.map((d) => ({ id: `doc-${d.slug}`, label: docName(d), keywords: [d.summary], media: <Icon name={docIcon(d)} size={20} /> })) },
      { label: t.demos, items: demos.map((d) => ({ id: `demo-${d.slug}`, label: d.title, keywords: [d.summary], media: <Icon name={d.icon} size={20} /> })) },
    ],
    // Beside the list: the result the pointer or the arrow keys are on.
    preview: (item: { id?: string }) => {
      const at = found.get(item.id!);
      return at ? <SearchPreview found={at} t={t} /> : null;
    },
    onSelect: (item: { id?: string }) => {
      const at = found.get(item.id!);
      if (!at) return;
      if ("doc" in at) turnTo(docPath(at.doc));
      else if ("app" in at) showDetails(at.app);
      else {
        // A demo is a card under the docs: there, from whichever page this is.
        turnTo(demoPath(at.demo));
      }
    },
  };
  // The page's own element in the shell, where <main> is the shell's.
  const Main = shell ? "div" : "main";
  return (
    <>
      {shell ? (
        <SearchDialog {...search} open={finding} onClose={() => setFinding(false)} />
      ) : (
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
        search={search}
        actions={[logIn, create]}
        sheetActions={[create, logIn]}
      />
      )}
      <Main className="ex-main">
        {page === "explore" ? (
          <Apps apps={apps} t={t} open={open} onDetails={showDetails} added={added} adding={adding} end={shell && <IconButton icon="search-01" label={t.searchAlto} onClick={() => setFinding(true)} />} catalog={shell?.store?.catalog} />
        ) : page === "docs" ? (
          // One that isn't there is the list, as the worker's 404 for it says.
          doc ? <DocPage doc={doc} t={t} go={turnTo} /> : <Docs t={t} go={turnTo} />
        ) : isLegal(page) ? (
          // In English in every language: the one text there is.
          <article data-deploy-check="legal" className="ex-prose ex-legal" lang="en" dangerouslySetInnerHTML={{ __html: legal[page].html }} />
        ) : page === "mac" ? (
          <AltoForMac dark={dark} />
        ) : null}
        <AppSheet open={detailed} onClose={closeDetails} t={t}>
          {detail && <AppDetails app={detail} t={t} added={added(detail)} adding={adding(detail)} add={() => open(detail)} tools={shell?.store?.tools} />}
        </AppSheet>
      </Main>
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
            {SOURCE_OPEN && <a href={SOURCE}>GitHub</a>}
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
    </>
  );
}
