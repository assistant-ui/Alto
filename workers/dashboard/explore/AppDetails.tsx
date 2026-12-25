// One app's details, in a sheet along the right edge of the explore page (AppSheet): its icon, name and who it is by, a button to add it (or
// a Coming soon badge, for an app not in the store yet), what it is for, a preview of it where there is one, an
// Information table, and the tools its files serve agents.
import { useEffect, useRef, useState, type ReactNode } from "react";
import apps from "virtual:store-apps";
import { AppIcon } from "./AppIcon";
import { Button, IconButton } from "./ds";
import type { Strings } from "./strings";
import { besideDialog } from "../src/lib/beside-dialog";

export type App = (typeof apps)[number];
/** A tool an app's files serve agents. */
export type Tool = { name: string; description?: string };

/**
 * A picture of the app's own page (pnpm app:stub <app>, 800 by 500 at twice the size), by its name in the catalog in
 * lower case with dashes: "PR Summaries" is previews/pr-summaries.jpg. An app with no picture shows none.
 */
const PREVIEWS = import.meta.glob<string>("./previews/*.jpg", { eager: true, import: "default" });
export const picture = (name: string) => PREVIEWS[`./previews/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`];

/** Where a did:web DID's document is (as src/lib/swbn/identity.ts reads it). A did:key is its own key, with no document. */
function didDocument(did: string): string | undefined {
  const [, method, host, ...path] = did.split(":");
  if (method !== "web" || !host) return undefined;
  return `https://${decodeURIComponent(host)}/${path.length ? path.join("/") : ".well-known"}/did.json`;
}

/** `add`: where its button goes (Home, or sign-in first: the store is in Home). `added`: the app is the person's already: the button is a tick, and opens it. */
export function AppDetails({ app, t, added, adding, add, tools }: { app: App; t: Strings; added: boolean; adding: boolean; add: () => void; tools?: (app: App) => Promise<Tool[] | null> }) {
  const shot = picture(app.name);
  const document = didDocument(app.did);
  // What the manifest lists, in the person's words; a name this page doesn't know is shown as written.
  const names: Record<string, string> = { ai: t.apiAi, microphone: t.apiMicrophone, files: t.apiFiles, install: t.apiInstall, "sign-in": t.apiSignIn, notifications: t.apiNotifications };
  const categories: Record<string, string> = { start: t.catStart, create: t.catCreate, voice: t.catVoice, accounts: t.catAccounts, agents: t.catAgents, developer: t.catDeveloper, system: t.catSystem };
  return (
    <article className="ex-app" aria-labelledby="ex-app-name">
      <header className="ex-app-head">
        <AppIcon name={app.name} {...(app.icon && { icon: app.icon })} size={56} />
        <div>
          <h2 id="ex-app-name">{app.name}</h2>
          <p>
            {t.by} {app.publisher}
          </p>
        </div>
        {app.soon ? (
          <span className="ex-app-soon">{t.soon}</span>
        ) : (
          <Button variant="primary" size="sm" icon={added ? "tick-02" : "add-01"} disabled={adding && !added} onClick={add}>
            {added ? t.added : t.add}
          </Button>
        )}
      </header>
      <p>{app.description}</p>
      {shot ? <img className="ex-details-preview" src={shot} alt="" width={800} height={500} /> : null}
      <section aria-labelledby="ex-app-info">
        <h3 id="ex-app-info">{t.info}</h3>
        <dl>
          <div>
            <dt>{t.developer}</dt>
            <dd>{app.publisher}</dd>
          </div>
          <div>
            <dt>{t.category}</dt>
            <dd>{categories[app.category] ?? t.catOther}</dd>
          </div>
          {app.needs ? (
            <div>
              <dt>{t.needs}</dt>
              <dd>{app.needs.charAt(0).toUpperCase() + app.needs.slice(1)}</dd>
            </div>
          ) : null}
          {app.apis ? (
            <div>
              <dt>{t.mayUse}</dt>
              <dd>{app.apis.length ? app.apis.map((api) => names[api] ?? api).join(", ") : t.none}</dd>
            </div>
          ) : null}
          <div>
            <dt>DID</dt>
            <dd>
              {document ? (
                <a href={document} target="_blank" rel="noreferrer">
                  {document.slice("https://".length)}
                </a>
              ) : (
                app.did
              )}
            </dd>
          </div>
        </dl>
      </section>
      {tools && !app.soon && <Tools key={app.did} app={app} t={t} read={tools} />}
    </article>
  );
}

/** The tools of `app`, once they are read; nothing for an app that lists none, or whose build can't be read. */
function Tools({ app, t, read }: { app: App; t: Strings; read: (app: App) => Promise<Tool[] | null> }) {
  const [list, setList] = useState<Tool[] | null>(null);
  useEffect(() => {
    let gone = false;
    void read(app).then((tools) => !gone && setList(tools), () => {});
    return () => {
      gone = true;
    };
    // Read once for an app: `read` is another function at each render.
  }, [app.did]);
  if (!list?.length) return null;
  return (
    <section aria-labelledby="ex-app-tools">
      <h3 id="ex-app-tools">{t.tools}</h3>
      <ul className="ex-app-tools">
        {list.map((tool) => (
          <li key={tool.name}>
            <code>{tool.name}</code>
            {tool.description && <span>{tool.description}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A sheet that slides in over the page's right edge, closed by its button, Escape or a press beside it. */
export function AppSheet({ open, onClose, t, children }: { open: boolean; onClose: () => void; t: Strings; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current;
    if (open && !el?.open) {
      el?.showModal();
      // Focus starts on the sheet, not on Add: nothing is ringed until the person tabs.
      el?.focus();
      el?.scrollTo(0, 0);
    } else if (!open && el?.open) el.close();
  }, [open]);
  return (
    <dialog ref={dialog} className="ex-details ex-sheet" tabIndex={-1} aria-labelledby="ex-app-name" onClose={onClose} onClick={(e) => besideDialog(e) && onClose()}>
      <div className="ex-sheet-bar">
        <IconButton icon="cancel-01" label={t.close} onClick={onClose} />
      </div>
      {children}
    </dialog>
  );
}
