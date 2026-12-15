import { useEffect, useState } from "react";
import { Button, Footer, IconSwap, NavBar } from "./ds";
import { LANGUAGES, choose, chosen, detected, setTheme, theme } from "./strings";

/** Signed in and let into Home (worker.ts landingPage sets <html data-signed-in>); never set by the dev server. */
const member = document.documentElement.hasAttribute("data-signed-in");

export function Explore() {
  const [lang, setLang] = useState(() => chosen() ?? detected);
  const [dark, setDark] = useState(() => theme() === "dark");
  const t = LANGUAGES.find((l) => l.code === lang)!.strings;
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <>
      <NavBar
        brand="appOS"
        brandHref="/explore"
        actions={
          <Button variant="outline" size="lg" onClick={() => location.assign(member ? "/" : `/api/auth/login?return=${encodeURIComponent("/")}`)}>
            {member ? t.open : t.logIn}
          </Button>
        }
      />
      <main />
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
