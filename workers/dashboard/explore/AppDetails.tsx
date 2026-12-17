// One app's details, in a dialog over the explore page, after the design system's AppDetails: its icon, name,
// who it is by and what it is for, a button to add it (or a Coming soon badge, for an app not in the App Store yet), a preview of it where there is one, and an Information table.
import { useEffect, useRef } from "react";
import apps from "virtual:store-apps";
import { AppIcon } from "./AppIcon";
import { Button } from "./ds";
import type { Strings } from "./strings";

export type App = (typeof apps)[number];

/**
 * A picture of the app's own page (pnpm app:stub <app>, 800 by 500 at twice the size), by its name in the catalog in
 * lower case with dashes: "PR Summaries" is previews/pr-summaries.jpg. An app with no picture shows none.
 */
const PREVIEWS = import.meta.glob<string>("./previews/*.jpg", { eager: true, import: "default" });
const preview = (name: string) => PREVIEWS[`./previews/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`];

/** `add`: where its button goes (Home, or sign-in first: the store is in Home). */
export function AppDetails({ app, t, add, onClose }: { app: App | undefined; t: Strings; add: () => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The last app stays drawn while the dialog closes.
  const last = useRef(app);
  if (app) last.current = app;
  const shown = last.current;
  useEffect(() => {
    const el = dialog.current;
    if (app && !el?.open) {
      el?.showModal();
      // Focus starts on the dialog, not on Add: nothing is ringed until the person tabs.
      el?.focus();
      el?.scrollTo(0, 0);
    } else if (!app && el?.open) el.close();
  }, [app]);
  const picture = shown && preview(shown.name);
  // What the manifest lists, in the person's words; a name this page doesn't know is shown as written.
  const names: Record<string, string> = { ai: t.apiAi, microphone: t.apiMicrophone, files: t.apiFiles, install: t.apiInstall, "sign-in": t.apiSignIn, notifications: t.apiNotifications };
  return (
    <dialog
      ref={dialog}
      className="ex-details"
      tabIndex={-1}
      aria-labelledby="ex-details-name"
      onClose={onClose}
      // A press on the backdrop is on the dialog itself, outside its panel.
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      {shown ? (
        <article className="ex-details-panel">
          <header className="ex-details-head">
            <AppIcon name={shown.name} {...(shown.icon && { icon: shown.icon })} size={64} />
            <div className="ex-details-id">
              <h2 id="ex-details-name">{shown.name}</h2>
              <p>
                {t.by} {shown.publisher}
                <span aria-hidden> · </span>
                {shown.description}
              </p>
            </div>
            {shown.soon ? (
              <span className="ex-details-soon">{t.soon}</span>
            ) : (
              <Button variant="primary" size="sm" icon="add-01" onClick={add}>
                {t.add}
              </Button>
            )}
          </header>
          {picture ? <img className="ex-details-preview" src={picture} alt="" width={800} height={500} /> : null}
          <section aria-labelledby="ex-details-info">
            <h3 id="ex-details-info">{t.info}</h3>
            <dl>
              <div>
                <dt>{t.developer}</dt>
                <dd>{shown.publisher}</dd>
              </div>
              {shown.needs ? (
                <div>
                  <dt>{t.needs}</dt>
                  <dd>{shown.needs.charAt(0).toUpperCase() + shown.needs.slice(1)}</dd>
                </div>
              ) : null}
              {shown.apis ? (
                <div>
                  <dt>{t.mayUse}</dt>
                  <dd>{shown.apis.length ? shown.apis.map((api) => names[api] ?? api).join(", ") : t.none}</dd>
                </div>
              ) : null}
            </dl>
          </section>
        </article>
      ) : null}
    </dialog>
  );
}
