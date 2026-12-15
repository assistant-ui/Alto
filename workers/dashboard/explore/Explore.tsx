import { useEffect, useRef, useState } from "react";
import { LANGUAGES, choose, chosen, detected, type Strings } from "./strings";

/** Signed in and let into Home (worker.ts landingPage sets <html data-signed-in>); never set by the dev server. */
const member = document.documentElement.hasAttribute("data-signed-in");

export function Explore() {
  const [lang, setLang] = useState(() => chosen() ?? detected);
  const t = LANGUAGES.find((l) => l.code === lang)!.strings;
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <>
      <header className="ex-header">
        <a className="ex-logo" href="/explore">
          <img src="/icons/icon.svg" alt="" width="22" height="22" />
          appOS
        </a>
        {member ? (
          <a className="ex-button" href="/">
            {t.open}
          </a>
        ) : (
          <a className="ex-button" href={`/api/auth/login?return=${encodeURIComponent("/")}`}>
            {t.logIn}
          </a>
        )}
      </header>
      <main />
      <footer className="ex-footer">
        <div className="ex-footer-bottom">
          <a href="https://www.agentbase.dev/">© {new Date().getFullYear()} AgentbaseAI Inc.</a>
          <div className="ex-footer-controls">
            <Cookies t={t} />
            <Language
              t={t}
              lang={lang}
              onChoose={(code) => {
                choose(code);
                setLang(code);
              }}
            />
          </div>
        </div>
      </footer>
    </>
  );
}

function Cookies({ t }: { t: Strings }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className="ex-control" onClick={() => dialog.current?.showModal()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <path d="M8 1.7a6.3 6.3 0 1 0 6.3 6.3 2.6 2.6 0 0 1-3.1-2.6A2.9 2.9 0 0 1 8 1.7Z" strokeLinejoin="round" />
          <circle cx="5.7" cy="6.6" r=".8" fill="currentColor" stroke="none" />
          <circle cx="6.6" cy="10.4" r=".8" fill="currentColor" stroke="none" />
          <circle cx="10.2" cy="9.6" r=".8" fill="currentColor" stroke="none" />
        </svg>
        {t.cookies}
      </button>
      {/* A click on the backdrop lands on the dialog itself. */}
      <dialog ref={dialog} className="ex-dialog" aria-labelledby="ex-cookies-title" onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}>
        <div className="ex-dialog-body">
          <h2 id="ex-cookies-title">{t.cookieTitle}</h2>
          <p>{t.cookieIntro}</p>
          <label className="ex-cookie">
            <input type="checkbox" checked disabled />
            <span>{t.necessary}</span>
            <small>{t.necessaryText}</small>
          </label>
          <form method="dialog">
            <button className="ex-solid" autoFocus>
              {t.done}
            </button>
          </form>
        </div>
      </dialog>
    </>
  );
}

function Language({ t, lang, onChoose }: { t: Strings; lang: string; onChoose: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  return (
    <div className="ex-language" ref={root}>
      <button className="ex-control" aria-haspopup="menu" aria-expanded={open} aria-label={t.language} onClick={() => setOpen(!open)}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" aria-hidden="true">
          <circle cx="8" cy="8" r="6.3" />
          <path d="M1.7 8h12.6M8 1.7c-3.2 3.4-3.2 9.2 0 12.6M8 1.7c3.2 3.4 3.2 9.2 0 12.6" />
        </svg>
        {LANGUAGES.find((l) => l.code === lang)!.name}
      </button>
      {open && (
        <div className="ex-menu" role="menu" aria-label={t.language}>
          {LANGUAGES.map((l) => (
            <button
              key={l.code}
              role="menuitemradio"
              aria-checked={l.code === lang}
              lang={l.code}
              onClick={() => {
                onChoose(l.code);
                setOpen(false);
              }}
            >
              <span>
                {l.name}
                {l.code === detected && <small>{t.auto}</small>}
              </span>
              {l.code === lang && (
                <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="m3.5 8.5 3 3 6-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
