import { useEffect, useState } from "react";
import docs from "virtual:docs";
import apps from "virtual:store-apps";
import { Button, Footer, Icon, IconSwap, NavBar } from "./ds";
import { AppDetails, type App } from "./AppDetails";
import { AppIcon } from "./AppIcon";
import { Apps } from "./Apps";
import { DemoViewer, Demos, demos, type Demo } from "./Demos";
import { DocReader, Docs, type Doc } from "./Docs";
import { LANGUAGES, choose, chosen, detected, setTheme, theme } from "./strings";

/** Signed in and let into Home (worker.ts landingPage sets <html data-signed-in>); never set by the dev server. */
const member = document.documentElement.hasAttribute("data-signed-in");

/** Home, with what a signed-out link to it carried (/?install=…, sent here by worker.ts shellFile) but not a sign-in's error. */
const query = new URLSearchParams(location.search);
query.delete("error");
query.delete("error_description");
const HOME = `/${query.size ? `?${query}` : ""}`;

/**
 * Home for a member, else sign-in, which comes back to Home. The sign-in drops a #fragment (a link's key, not one of
 * this page's own #ex-… sections), so it is kept for the shell to put back as it starts (members-only.ts SIGN_IN_JS).
 */
function open() {
  if (member) return location.assign(HOME);
  try {
    if (location.hash && !location.hash.startsWith("#ex-")) sessionStorage.setItem("appos:return-hash", JSON.stringify({ path: HOME, hash: location.hash }));
  } catch {}
  location.assign(`/api/auth/login?return=${encodeURIComponent(HOME)}`);
}

export function Explore() {
  const [lang, setLang] = useState(() => chosen() ?? detected);
  const [detail, setDetail] = useState<App>();
  const [doc, setDoc] = useState<Doc>();
  const [demo, setDemo] = useState<Demo>();
  const [dark, setDark] = useState(() => theme() === "dark");
  const t = LANGUAGES.find((l) => l.code === lang)!.strings;
  const label = member ? t.open : t.logIn;
  // Log in (Home, for a member) and Create, which goes to the developer page, through sign-in first when signed out.
  const logIn = (
    <Button key="in" variant="outline" size="lg" onClick={open}>
      {label}
    </Button>
  );
  const create = (
    <Button key="create" variant="primary" size="lg" onClick={() => location.assign(member ? "/dev" : `/api/auth/login?return=${encodeURIComponent("/dev")}`)}>
      {t.create}
    </Button>
  );
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <>
      <NavBar
        brand="appOS"
        brandHref="/explore"
        links={[
          { label: t.apps, href: "#ex-apps", current: true },
          { label: t.docs, href: "#ex-docs" },
          { label: t.demos, href: "#ex-demos" },
        ]}
        search={{
          label: t.searchApps,
          placeholder: t.searchApps,
          emptyLabel: t.noMatch,
          groups: [
            { label: t.apps, items: apps.map((app) => ({ label: app.name, keywords: [app.description], media: <AppIcon name={app.name} size={20} /> })) },
            { label: t.docs, items: docs.map((d) => ({ label: d.title, keywords: [d.summary], media: <Icon name="file-01" size={20} /> })) },
            { label: t.demos, items: demos.map((d) => ({ label: d.title, keywords: [d.summary], media: <Icon name={d.icon} size={20} /> })) },
          ],
          onSelect: (item) => {
            const found = docs.find((d) => d.title === item.label);
            const shown = demos.find((d) => d.title === item.label);
            if (found) setDoc(found);
            else if (shown) setDemo(shown);
            else setDetail(apps.find((app) => app.name === item.label));
          },
        }}
        actions={[logIn, create]}
        sheetActions={[create, logIn]}
        pill={{ title: t.explore, action: <Button variant="outline" onClick={open}>{label}</Button> }}
      />
      <main>
        <Apps t={t} open={open} onDetails={setDetail}>
          <Docs t={t} onOpen={setDoc} />
          <Demos label={t.demos} onOpen={setDemo} />
        </Apps>
        <DocReader doc={doc} onOpen={setDoc} onClose={() => setDoc(undefined)} />
        <DemoViewer demo={demo} onClose={() => setDemo(undefined)} />
        <AppDetails app={detail} t={t} add={open} onClose={() => setDetail(undefined)} />
      </main>
      <Footer
        note={<a href="https://www.agentbase.dev/">© {new Date().getFullYear()} AgentbaseAI Inc.</a>}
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
