// Publish: an app made or forked on this device goes on alto.town, at the person's public name, where anyone can see it
// and add it to their Alto (workers/cloud/apps/publishing/mint.ts publishApp). It says what that means before the first press, asks for
// the name once, and after that offers the app's page, an update and taking it down. An app with no page may also go on
// a page the person has already, as its next update: Alto asks when one has the app's name, as on another computer.
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { PublishedApp, Publishing } from "../../../cloud/apps/publishing/mint";
import { TOWN } from "../../../cloud/town-did.ts";
import { getApp, listApps, updateApp } from "../apps/records/store";
import type { AppSummary, InstalledApp } from "../apps/records/model";
import { useAccount } from "../account/session";
import { appBytes } from "../apps/bundles/bytes";
import { signIn } from "../account/sign-in/sign-in";
import { publicHeritage } from "../apps/install/heritage";
import { withFields } from "../../../../packages/app-bundle/src/swbn/integrity";
import { useCopy } from "alto-ui/use-copy";
import { ghostButton } from "../components/button";
import { Dialog, dialogActions, STILL_ON, useHeld } from "../components/dialog";
import { Skeleton } from "../components/skeleton-reveal";
import { appFieldError, sheetLook } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { noWayBack } from "../account/identity/profile";
import { CLOUD_NAME } from "../../../../packages/protocol/src/live-workers";
import { failed, say } from "../shell/panels/say";
import { publishApp, publishedHere, publishing, unpublishApp } from "./publishing";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const points = "m-0 mt-4 p-0 list-none grid gap-2 text-ui leading-ui text-ink-secondary";
const nameField = "flex items-center h-9 py-0 px-3.5 border border-border rounded-full bg-background text-body [transition:border-color_150ms_ease-in-out] focus-within:border-focus-line data-invalid:border-danger [&_input]:min-w-0 [&_input]:flex-1 [&_input]:h-full [&_input]:p-0 [&_input]:border-none [&_input]:outline-none [&_input]:[background:none] [&_input]:text-foreground [&_input]:text-body";
const link = "p-0 border-0 [background:none] text-ui leading-ui text-muted-foreground underline underline-offset-2 hover:text-foreground";
const pageChoice = "w-full h-auto flex flex-col items-start gap-0.5 py-2.5 px-3.5 border border-border rounded-lg bg-background text-foreground text-left font-normal wrap-anywhere [&:hover:not(:disabled)]:border-muted-foreground [&:hover:not(:disabled)]:bg-subtle focus-visible:border-muted-foreground focus-visible:bg-subtle";
const hint = "mt-1.5 mx-3.5 mb-0 text-ui leading-ui text-muted-foreground";

type Doing = "publish" | "unpublish";
/** A name as two of them are compared: "Notes" and "notes " are one. */
const called = (name: string) => name.normalize("NFKC").trim().toLowerCase();
const address = (page: string) => page.slice("https://".length);

export default function PublishDialog({ app, onClose }: { app: Pick<AppSummary, "id" | "name" | "bundleId" | "publishedAs" | "publishing">; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const signedOut = useAccount().status === "signed-out";
  const { named, signInLabel } = useCloudSignIn();
  const [state, setState] = useState<Publishing>();
  const [as, setAs] = useState(() => [app.publishedAs ?? []].flat());
  const [name, setName] = useState("");
  const [doing, setDoing] = useState<Doing>();
  // A big app on a slow line takes longer than anybody should be held here.
  const held = useHeld(!!doing);
  /** Closed: how what went on ended is said by Alto then. */
  const closed = useRef(false);
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);
  /** The page of theirs this app goes on, being picked ("pick") or picked; "new": a page of its own, as they said. Not said yet: Alto asks if a page has the app's name. */
  const [onto, setOnto] = useState<"pick" | "new" | PublishedApp>();
  /** The other apps in this browser: a page one of them is published as is updated from there. Null: not known, so no page is offered. */
  const [others, setOthers] = useState<Pick<InstalledApp, "publishedAs" | "publishing">[] | null>();
  useEffect(() => {
    let gone = false;
    listApps().then((all) => gone || setOthers(all.filter((a) => a.id !== app.id)), () => gone || setOthers(null));
    return () => void (gone = true);
  }, [app.id]);

  useEffect(() => {
    if (signedOut) return;
    let gone = false;
    publishing().then(
      (s) => gone || (setState(s), setName(s.keptBack ? "" : s.name)),
      (e: unknown) => gone || setError(message(e)),
    );
    return () => void (gone = true);
  }, [signedOut]);

  const mine = state && publishedHere(state.apps, { publishedAs: as, publishing: app.publishing });
  const { said, copy } = useCopy(mine?.page ?? "");
  // Their name is asked for once: not when it is on alto.town already.
  const asksName = !!state && (!state.confirmed || state.keptBack);
  const wanted = name.trim().toLowerCase().replace(/^@/, "");
  // Pages this app could go on: theirs (the cloud lists only the account's own), still offered, and no other app's here.
  const pages = state && others && !mine && !asksName ? state.apps.filter((a) => a.page && !a.down && !others.some((o) => publishedHere([a], o))) : [];
  const same = pages.filter((a) => called(a.name ?? "") === called(app.name));
  const unasked = onto === undefined;
  const page = typeof onto === "object" ? onto : unasked && same.length === 1 ? same[0] : undefined;
  const choices = onto === "pick" ? pages : unasked && same.length > 1 ? same : undefined;

  const run = (what: Doing, work: () => Promise<Publishing>, said: string) => {
    if (doing) return;
    setDoing(what);
    setError(undefined);
    setDone(undefined);
    work()
      .then((s) => {
        if (closed.current) return say(what === "publish" ? `${app.name} is published.` : said);
        setState(s);
        setAsking(false);
        setOnto(undefined);
        setDone(said);
      }, (e: unknown) => (closed.current ? failed(e) : setError(message(e))))
      .finally(() => setDoing(undefined));
  };
  const publish = (e?: FormEvent, page?: PublishedApp) => {
    e?.preventDefault();
    run(
      "publish",
      async () => {
        const full = await getApp(app.id);
        if (!full) throw new Error("This app is no longer installed.");
        // Which app here it is, and which ones only here it was made from, the cloud isn't told.
        const bytes = withFields(new Uint8Array(await appBytes(full)), ({ did: _did, heritage, ...fields }) => {
          const told = publicHeritage(heritage);
          return { ...fields, ...(told ? { heritage: told } : {}) };
        });
        if (mine) return publishApp(state!.user, bytes, { app: mine.slug }, asksName ? wanted : undefined);
        const note = async (did: string) => {
          // Beside what another tab's dialog noted since this one opened.
          await updateApp(app.id, { publishedAs: (noted) => [...new Set([noted ?? [], did].flat())] }, { notify: true });
          setAs([(await getApp(app.id))?.publishedAs ?? did].flat());
        };
        if (page) {
          // The page they were shown and said yes to, of the account that listed it, and nothing else.
          const now = await publishApp(state!.user, bytes, { app: page.slug });
          await note(page.did);
          return now;
        }
        // Kept before it is sent: tried again, with its answer lost, it is the same app and never a second one.
        const once = full.publishing ?? crypto.randomUUID();
        await updateApp(app.id, { publishing: once });
        const now = await publishApp(state!.user, bytes, { once }, asksName ? wanted : undefined);
        await note(now.published);
        return now;
      },
      mine?.page || page ? "The update is out. People who have the app get it when their Alto next checks." : "Anyone can open it from its page now.",
    );
  };
  const problem = error ? (
    <p id="publish-error" className={appFieldError} role="alert">
      {error}
    </p>
  ) : (
    doing && !held && (
      <p className={hint} role="status">
        {STILL_ON}
      </p>
    )
  );
  const close = (label: string) => (
    <button type="button" className="ghost" disabled={held} onClick={() => dialog.current?.close()}>
      {label}
    </button>
  );

  /** In place of a button that does nothing meanwhile, once it may be closed. */
  const leave = doing && !held && close("Close");

  let heading = `Publish ${app.name}?`;
  let body;
  if (signedOut) {
    body = (
      <>
        <p className={hint}>Publishing needs {named ? `an ${CLOUD_NAME} account` : "an account"}, for the name you publish under.</p>
        <div className={dialogActions}>
          {close("Cancel")}
          <button type="button" onClick={() => signIn("/")}>
            {signInLabel}
          </button>
        </div>
      </>
    );
  } else if (!state || (!mine && others === undefined)) {
    // Also until the apps here are read: no form that the question would then take the place of.
    body = (
      <>
        {error ? problem : <div className="mt-5"><Skeleton width="100%" height={96} radius={12} /></div>}
        <div className={dialogActions}>{close("Close")}</div>
      </>
    );
  } else if (mine?.down) {
    heading = `Alto took down ${app.name}`;
    body = (
      <>
        <p className="mt-4 mb-0">Nobody can get it from {TOWN}, and it can't be published again. Write to contact@assistant-ui.com if you think that is a mistake. Your own copy here stays as it is.</p>
        <div className={dialogActions}>{close("Close")}</div>
      </>
    );
  } else if (mine?.page && asking) {
    heading = `Take down ${app.name}?`;
    body = (
      <>
        <p className="mt-4 mb-0">Its page goes, and nobody new can get it. People who have it keep it, without updates. You can publish it again later.</p>
        {problem}
        <div className={dialogActions}>
          {leave || (
            <button type="button" className="ghost" disabled={!!doing} onClick={() => setAsking(false)}>
              Cancel
            </button>
          )}
          <button type="button" className="danger" disabled={!!doing} aria-busy={doing === "unpublish"} onClick={() => run("unpublish", () => unpublishApp(state.user, mine.slug), `${app.name} is taken down.`)}>
            {doing === "unpublish" ? "Taking down…" : "Take down"}
          </button>
        </div>
      </>
    );
  } else if (mine?.page) {
    const page = mine.page;
    heading = `${app.name} is published`;
    body = (
      <>
        <div className="mt-4 flex items-center gap-2 min-w-0">
          <a className="flex-1 min-w-0 text-foreground underline underline-offset-2" href={page} target="_blank" rel="noopener noreferrer">
            {page.slice("https://".length)}
          </a>
          <button type="button" className={ghostButton} onClick={copy}>
            {said ?? "Copy link"}
          </button>
        </div>
        <p className="mt-3 mb-0 text-muted-foreground" role="status">
          {done ?? "What you change here stays here until you publish an update."}
        </p>
        {problem}
        <div className={dialogActions}>
          {leave || (
            <button type="button" className="ghost" disabled={!!doing} onClick={() => (setAsking(true), setDone(undefined), setError(undefined))}>
              Take down…
            </button>
          )}
          <button type="button" disabled={!!doing} aria-busy={doing === "publish"} onClick={() => publish()}>
            {doing === "publish" ? "Publishing…" : "Publish update"}
          </button>
        </div>
      </>
    );
  } else if (!mine && choices) {
    heading = unasked ? `You already have pages called ${app.name}` : "Which page do you want to update?";
    body = (
      <>
        <ul className="m-0 mt-4 p-0 list-none grid gap-2">
          {choices.map((a) => (
            <li key={a.did}>
              <button type="button" className={pageChoice} onClick={() => setOnto(a)}>
                <span>{a.name ?? a.slug}</span>
                <span className="text-ui leading-ui text-muted-foreground">{address(a.page!)}</span>
              </button>
            </li>
          ))}
        </ul>
        <div className={dialogActions}>
          <button type="button" className={unasked ? undefined : "ghost"} onClick={() => setOnto("new")}>
            {unasked ? "Publish as a new page" : "Back"}
          </button>
        </div>
      </>
    );
  } else if (!mine && page) {
    const its = page.name ?? page.slug;
    heading = unasked ? `You already have a page called ${its}` : `Update ${its} with this app?`;
    body = (
      <>
        <p className="mt-4 mb-0">
          <a className="text-foreground underline underline-offset-2" href={page.page} target="_blank" rel="noopener noreferrer">
            {address(page.page!)}
          </a>
        </p>
        <p className="mt-3 mb-0">
          This app has never gone on that page from this browser, so Alto can't tell if it is the same app. Updating puts this app on that page and sends it to everyone who has {its}; in Mint you can go back to the version before.
        </p>
        {problem}
        <div className={dialogActions}>
          {/* Asked by Alto, the new page is the dark one: an app somebody sent looks the same as their own from another browser. */}
          {leave || (!unasked && (
            <button type="button" className="ghost" disabled={!!doing} onClick={() => (setOnto("pick"), setError(undefined))}>
              Back
            </button>
          ))}
          <button type="button" className={unasked ? "ghost" : undefined} disabled={!!doing} aria-busy={doing === "publish"} onClick={() => publish(undefined, page)}>
            {doing === "publish" ? "Publishing…" : "Update that page"}
          </button>
          {unasked && (
            <button type="button" disabled={!!doing} onClick={() => (setOnto("new"), setError(undefined))}>
              Publish as a new page
            </button>
          )}
        </div>
      </>
    );
  } else {
    body = (
      <form onSubmit={publish}>
        {done && (
          <p className="mt-0 mb-4 text-muted-foreground" role="status">
            {done}
          </p>
        )}
        <ul className={points}>
          <li>Anyone can see it, get it and read its code, until you take it down.</li>
          <li>It starts empty: none of your files go with it.</li>
          <li>Later changes go out only when you publish again.</li>
        </ul>
        {asksName ? (
          <div className="mt-5">
            <label htmlFor="publish-name" className="block mx-3.5 mb-1.5 text-ui leading-ui">
              Your public name
            </label>
            <div className={nameField} data-invalid={error ? "" : undefined}>
              <input
                id="publish-name"
                autoFocus
                value={name}
                readOnly={!!doing}
                maxLength={32}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "publish-error" : "publish-hint"}
                onChange={(e) => {
                  setName(e.target.value);
                  setError(undefined);
                }}
              />
              <span className="text-muted-foreground">.{TOWN}</span>
            </div>
            {problem || (
              <p id="publish-hint" className={hint}>
                {state.keptBack && !wanted
                  ? `Your handle, @${state.name}, could be taken for a company, for Alto or for its team, so pick another name. It becomes your handle.`
                  : wanted && wanted !== state.name
                    ? `This changes your handle from @${state.name} to @${wanted}, in your files' addresses too. ${noWayBack(state.name) ?? "A handle changes at most once in 30 days."}`
                    : "It is your Alto handle, and on the page of every app you publish."}
              </p>
            )}
          </div>
        ) : (
          <>
            <p className="mt-4 mb-0 text-muted-foreground">
              By {state.name}.{TOWN}
            </p>
            {problem}
            {pages.length > 0 && (
              <button type="button" className={`${link} mt-3`} disabled={!!doing} onClick={() => (setOnto("pick"), setError(undefined), setDone(undefined))}>
                Update a page you already have instead
              </button>
            )}
          </>
        )}
        <div className={dialogActions}>
          {leave || close("Cancel")}
          <button disabled={!!doing || (asksName && !wanted)} aria-busy={doing === "publish"}>
            {doing === "publish" ? "Publishing…" : "Publish"}
          </button>
        </div>
      </form>
    );
  }
  return (
    <Dialog ref={dialog} className={sheetLook} dismissOnBackdrop busy={held} onClose={() => ((closed.current = true), onClose())} heading={heading}>
      {body}
    </Dialog>
  );
}
