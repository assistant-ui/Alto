import { useEffect, useState, type MouseEvent } from "react";
import docs from "virtual:docs";
import legal from "virtual:legal";
import apps from "virtual:store-apps";
import { Button, Footer, Icon, IconSwap, NavBar } from "./ds";
import { AppDetails, type App } from "./AppDetails";
import { AppIcon } from "./AppIcon";
import { Apps, type Tab } from "./Apps";
import { Demos, demos } from "./Demos";
import { DocReader, Docs, docIcon, docName, type Doc } from "./Docs";
import { SearchPreview, type Found } from "./SearchPreview";
import { PAGES, isLegal, pageAt, type Page } from "./pages";
import { LANGUAGES, choose, chosen, detected, setTheme, theme } from "./strings";
import { leave, signIn } from "../src/lib/sign-in";
import { STARTERS } from "../src/lib/public-apps";

/** Signed in and let into Home (worker.ts landingPage sets <html data-signed-in>); never set by the dev server. */
const member = document.documentElement.hasAttribute("data-signed-in");

/**
 * Set where Alto refused the page that was asked for (worker.ts landingPage sets <html data-refused>): "" signed out,
 * else who is signed in and has no access. This page says so there, in its own look, in place of the shell.
 */
const refused = document.documentElement.dataset.refused;
const REFUSED_AT = refused === undefined ? undefined : location.pathname;
/** What is shown: one of the page's own pages, or that Alto is private. */
type Shown = Page | "private";
const shownAt = (): Shown => pageAt(location.pathname) ?? (location.pathname === REFUSED_AT ? "private" : "explore");

/** A link into the docs: #docs opens the Docs tab, #docs/<slug> that page too (the shell's Help and Build with agents, src/name.ts). */
const DOCS_LINK = /^#docs(?:\/([\w-]+))?$/.exec(location.hash);
const linkedDoc = DOCS_LINK?.[1] ? docs.find((d) => d.slug === DOCS_LINK[1]) : undefined;

/** Home. */
const HOME = "/";

/**
 * Home for a member, else sign-in, which comes back to Home. The sign-in drops a #fragment (a link's key), so it is
 * kept for the shell to put back as it starts (src/lib/sign-in.ts).
 */
function open(app?: { name: string }) {
  if (member) return leave(HOME);
  // Canvas and Stickies work signed out, on Home as a guest's: their Add goes there, not to sign-in.
  if (app && GUEST_APPS.has(app.name)) return leave(HOME);
  signIn(HOME + location.hash);
}

/** The apps a signed-out Home starts with (src/lib/public-apps.ts). */
const GUEST_APPS = new Set<string>(STARTERS.map((a) => a.name));

/** What search finds, by the id of its row in the dialog. */
const FOUND = new Map<string, Found>([...apps.map((app, i) => [`app-${i}`, { app }] as const), ...docs.map((doc) => [`doc-${doc.slug}`, { doc }] as const), ...demos.map((demo) => [`demo-${demo.slug}`, { demo }] as const)]);

export function Explore() {
  const [lang, setLang] = useState(() => chosen() ?? detected);
  const [detail, setDetail] = useState<App>();
  const [doc, setDoc] = useState<Doc | undefined>(linkedDoc);
  // Explore's tab, and the demo search picked, which its tab brings into view.
  const [tab, setTab] = useState<Tab>(DOCS_LINK ? "docs" : "apps");
  const [demo, setDemo] = useState<{ slug: string }>();
  const [dark, setDark] = useState(() => theme() === "dark");
  // Which of the page's own pages this is (pages.ts): Explore, the privacy policy or the terms.
  const [page, setPage] = useState<Shown>(shownAt);
  useEffect(() => {
    const back = () => setPage(shownAt());
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, []);
  /** A link to one of them, shown without a page load. */
  const link = (path: keyof typeof PAGES, name: string) => ({
    label: name,
    href: path,
    current: page === PAGES[path],
    onClick: (e: MouseEvent) => {
      e.preventDefault();
      const next = PAGES[path];
      if (next !== page) history.pushState(null, "", path);
      setPage(next);
      scrollTo(0, 0);
    },
  });
  const t = LANGUAGES.find((l) => l.code === lang)!.strings;
  const label = member ? t.open : t.logIn;
  // Log in (Home, for a member) and Create, which goes to the developer page, through sign-in first when signed out.
  const logIn = (
    <Button key="in" variant="outline" size="lg" onClick={() => open()}>
      {label}
    </Button>
  );
  const create = (
    <Button key="create" variant="primary" size="lg" onClick={() => (member ? leave("/dev") : signIn("/dev"))}>
      {t.create}
    </Button>
  );
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  useEffect(() => {
    document.title = page !== "private" && isLegal(page) ? `${legal[page].title} · Alto` : "Alto";
  }, [page]);
  return (
    <>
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
        links={[link("/explore", t.explore)]}
        sticky
        search={{
          label: t.searchAlto,
          placeholder: t.searchAlto,
          emptyLabel: t.noMatch,
          groups: [
            { label: t.apps, items: apps.map((app, i) => ({ id: `app-${i}`, label: app.name, keywords: [app.description, app.finds ?? ""], media: <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={20} /> })) },
            { label: t.docs, items: docs.map((d) => ({ id: `doc-${d.slug}`, label: docName(d), keywords: [d.summary], media: <Icon name={docIcon(d)} size={20} /> })) },
            { label: t.demos, items: demos.map((d) => ({ id: `demo-${d.slug}`, label: d.title, keywords: [d.summary], media: <Icon name={d.icon} size={20} /> })) },
          ],
          // Beside the list: the result the pointer or the arrow keys are on.
          preview: (item) => {
            const found = FOUND.get(item.id!);
            return found ? <SearchPreview found={found} t={t} /> : null;
          },
          onSelect: (item) => {
            const found = FOUND.get(item.id!);
            if (!found) return;
            if ("doc" in found) setDoc(found.doc);
            else if ("app" in found) setDetail(found.app);
            else {
              // A demo is a card on Explore's Demos tab: there, from whichever page this is.
              if (page !== "explore") history.pushState(null, "", "/explore");
              setPage("explore");
              setTab("demos");
              setDemo({ slug: found.demo.slug });
            }
          },
        }}
        actions={[logIn, create]}
        sheetActions={[create, logIn]}
      />
      <main>
        {page === "explore" ? (
          <Apps t={t} open={open} onDetails={setDetail} tab={tab} onTab={setTab} docs={<Docs t={t} onOpen={setDoc} />} demos={<Demos t={t} shown={demo} />} />
        ) : page === "privacy" || page === "terms" ? (
          // In English in every language: the one text there is.
          <article className="ex-prose ex-legal" lang="en" dangerouslySetInnerHTML={{ __html: legal[page].html }} />
        ) : page === "private" ? (
          // Alto is private for now: who may come in, and the ways on. Sign in comes back to the page that was asked for.
          <section className="ex-empty" aria-labelledby="ex-empty-name">
            <h1 id="ex-empty-name">Alto</h1>
            <p>{refused ? t.noAccess.replace("{who}", refused) : t.privateText}</p>
            <div>
              <Button variant="outline" onClick={link("/explore", t.explore).onClick}>
                {t.explore}
              </Button>
              {refused ? (
                <form method="post" action="/api/auth/logout">
                  <Button variant="outline" type="submit">
                    {t.signOut}
                  </Button>
                </form>
              ) : (
                <Button variant="outline" onClick={() => signIn()}>
                  {t.logIn}
                </Button>
              )}
            </div>
          </section>
        ) : null}
        <DocReader doc={doc} onOpen={setDoc} onClose={() => setDoc(undefined)} />
        <AppDetails app={detail} t={t} add={() => open(detail)} onClose={() => setDetail(undefined)} />
      </main>
      <Footer
        note={
          <>
            <a href="https://www.agentbase.dev/">© {new Date().getFullYear()} AgentbaseAI Inc.</a>
            <a href="/privacy">{t.privacy}</a>
            <a href="/terms">{t.terms}</a>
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
