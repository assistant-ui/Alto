// Publish: an app made or forked on this device goes on alto.town, at the person's public name, where anyone can see it
// and add it to their Alto (workers/cloud/apps/publishing/mint.ts publishApp). It says what that means before the first press, asks for
// the name once, and after that offers the app's page, an update and taking it down.
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Publishing } from "../../../cloud/apps/publishing/mint";
import { TOWN } from "../../../cloud/town-did.ts";
import { getApp, updateApp } from "../apps/records/store";
import type { AppSummary } from "../apps/records/model";
import { useAccount } from "../account/session";
import { appBytes } from "../apps/bundles/bytes";
import { signIn } from "../account/sign-in/sign-in";
import { publicHeritage } from "../apps/install/heritage";
import { withFields } from "../../../../packages/app-bundle/src/swbn/integrity";
import { useCopy } from "alto-ui/use-copy";
import { ghostButton } from "../components/button";
import { Dialog, dialogActions } from "../components/dialog";
import { Skeleton } from "../components/skeleton-reveal";
import { appFieldError, sheetLook } from "../components/looks";
import { useCloudSignIn } from "../account/identity/host-accounts";
import { CLOUD_NAME } from "../lib/live-workers/model";
import { publishApp, publishing, unpublishApp } from "./publishing";
import { Name, Marked } from "../components/file-name";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

const points = "m-0 mt-4 p-0 list-none grid gap-2 text-ui leading-ui text-ink-secondary";
const nameField = "flex items-center h-9 py-0 px-3.5 border border-border rounded-full bg-background text-body [transition:border-color_150ms_ease-in-out] focus-within:border-focus-line data-invalid:border-danger [&_input]:min-w-0 [&_input]:flex-1 [&_input]:h-full [&_input]:p-0 [&_input]:border-none [&_input]:outline-none [&_input]:[background:none] [&_input]:text-foreground [&_input]:text-body";
const hint = "mt-1.5 mx-3.5 mb-0 text-ui leading-ui text-muted-foreground";

type Doing = "publish" | "unpublish";

export default function PublishDialog({ app, onClose }: { app: Pick<AppSummary, "id" | "name" | "publishedAs">; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const signedOut = useAccount().status === "signed-out";
  const { named, signInLabel } = useCloudSignIn();
  const [state, setState] = useState<Publishing>();
  const [as, setAs] = useState(() => [app.publishedAs ?? []].flat());
  const [name, setName] = useState("");
  const [doing, setDoing] = useState<Doing>();
  const [done, setDone] = useState<string>();
  const [error, setError] = useState<string>();
  const [asking, setAsking] = useState(false);

  useEffect(() => {
    if (signedOut) return;
    let gone = false;
    publishing().then(
      (s) => gone || (setState(s), setName(s.keptBack ? "" : s.name)),
      (e: unknown) => gone || setError(message(e)),
    );
    return () => void (gone = true);
  }, [signedOut]);

  const mine = state?.apps.find((a) => as.includes(a.did));
  const { said, copy } = useCopy(mine?.page ?? "");
  // Their name is asked for once: not when it is on alto.town already.
  const asksName = !!state && (!state.confirmed || state.keptBack);
  const wanted = name.trim().toLowerCase().replace(/^@/, "");

  const run = (what: Doing, work: () => Promise<Publishing>, said: string) => {
    if (doing) return;
    setDoing(what);
    setError(undefined);
    setDone(undefined);
    work()
      .then((s) => {
        setState(s);
        setAsking(false);
        setDone(said);
      }, (e: unknown) => setError(message(e)))
      .finally(() => setDoing(undefined));
  };
  const publish = (e?: FormEvent) => {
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
        // Kept before it is sent: tried again, with its answer lost, it is the same app and never a second one.
        const once = full.publishing ?? crypto.randomUUID();
        await updateApp(app.id, { publishing: once });
        const now = await publishApp(state!.user, bytes, { once }, asksName ? wanted : undefined);
        // Beside what another tab's dialog noted since this one opened.
        const all = [...new Set([(await getApp(app.id))?.publishedAs ?? [], now.published].flat())];
        await updateApp(app.id, { publishedAs: all }, { notify: true });
        setAs(all);
        return now;
      },
      mine?.page ? "The update is out. People who have the app get it when their Alto next checks." : "Anyone can open it from its page now.",
    );
  };
  const problem = error && (
    <p id="publish-error" className={appFieldError} role="alert">
      {error}
    </p>
  );
  const close = (label: string) => (
    <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
      {label}
    </button>
  );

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
  } else if (!state) {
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
          <button type="button" className="ghost" disabled={!!doing} onClick={() => setAsking(false)}>
            Cancel
          </button>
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
          <button type="button" className="ghost" disabled={!!doing} onClick={() => (setAsking(true), setDone(undefined), setError(undefined))}>
            Take down…
          </button>
          <button type="button" disabled={!!doing} aria-busy={doing === "publish"} onClick={() => publish()}>
            {doing === "publish" ? "Publishing…" : "Publish update"}
          </button>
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
          <li>Later changes go out only when you publish again, from this browser.</li>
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
                <Marked names={[`@${state.name}`, `@${wanted}`]}>
                  {state.keptBack && !wanted
                    ? `Your handle, @${state.name}, could be taken for a company, for Alto or for its team, so pick another name. It becomes your handle.`
                    : wanted && wanted !== state.name
                      ? `This changes your handle from @${state.name} to @${wanted}, in your files' addresses too. A handle changes at most once in 30 days.`
                      : "It is your Alto handle, and on the page of every app you publish."}
                </Marked>
              </p>
            )}
          </div>
        ) : (
          <>
            <p className="mt-4 mb-0 text-muted-foreground">
              By <Name>{state.name}.{TOWN}</Name>
            </p>
            {problem}
          </>
        )}
        <div className={dialogActions}>
          {close("Cancel")}
          <button disabled={!!doing || (asksName && !wanted)} aria-busy={doing === "publish"}>
            {doing === "publish" ? "Publishing…" : "Publish"}
          </button>
        </div>
      </form>
    );
  }
  return (
    <Dialog ref={dialog} className={sheetLook} dismissOnBackdrop={!doing} onCancel={(e) => doing && e.preventDefault()} onClose={onClose} heading={heading}>
      {body}
    </Dialog>
  );
}
