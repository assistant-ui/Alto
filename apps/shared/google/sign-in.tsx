// Signing in to Google from an app's page, the one way for every app that reads Google (Mail, Calendar): the host's
// sign-in (liveWorker.oauth(client), with the app's client definition). The page never sees a code or a
// token: Google sends the code to the host, which hands it to the app's file, which redeems it and keeps the tokens.
import { CloudError, type LiveWorker, type OAuthClient, type OAuthState } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { Button, Input } from "alto-ui";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { useCallback, useEffect, useState, type ReactElement } from "react";
import { callDirect, problemOf, type Problem } from "../direct";
import { openAppFile } from "../open-file";

/** How the app says what it reads. */
interface GoogleWords {
  /** The app ("Mail"). */
  app: string;
  /** What it reads ("Gmail"). */
  service: string;
  /** The Google API to turn on for one's own client ("Gmail API"). */
  api: string;
  /** Its scope's short name ("gmail.readonly"). */
  scope: string;
  /** The person's data, in words ("your mail"). */
  yours: string;
}

type GoogleClient = OAuthClient & { clientSecret: string };
type OAuthError = NonNullable<Extract<OAuthState, { status: "signed-out" }>["error"]>;

const LAST_TRY: Record<OAuthError, (w: GoogleWords) => string> = {
  denied: () => "Google sign-in was cancelled.",
  scope: (w) => `Google didn't give access to ${w.service}: sign in again and leave its box ticked on Google's consent screen.`,
  failed: () => "Google sign-in didn't finish. Try again.",
};

type GooglePage<Status> = {
  client: GoogleClient;
  words: GoogleWords;
  description: string;
  account: (status: Status) => string | undefined;
  kept?: {
    get(id: string): Promise<Status | undefined>;
    put(id: string, status: Status): Promise<void>;
    clear(worker: LiveWorker): Promise<unknown>;
  };
  content: (worker: LiveWorker, status: Status, onSettings: () => void) => ReactElement | null;
};

export async function openGoogleApp<Status>(page: GooglePage<Status>) {
  const { app } = page.words;
  const { worker, problem } = await openAppFile(app, `Open ${app} from Alto's Home.`);
  if (!worker) return <Message text={problem ?? ""} action={{ label: "Try again", run: () => location.reload() }} />;
  return <App worker={worker} page={page} />;
}

function Header({ onDone }: { onDone?: () => void }) {
  return (
    <header className="flex h-bar items-center border-b bg-background px-gutter">
      <h1 className="text-title"><AppName /></h1>
      {onDone && (
        <Button className="ml-auto" variant="ghost" size="sm" onClick={onDone}>
          Done
        </Button>
      )}
    </header>
  );
}

/** A page of words, with its way on when it's a problem (`action`). */
function Message({ text, action }: { text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="text-body">
      <Header />
      <p className="px-gutter py-6 text-center text-muted-foreground">{text}</p>
      {action && (
        <div className="flex justify-center">
          <Button onClick={action.run}>{action.label}</Button>
        </div>
      )}
    </div>
  );
}

function App<Status>({ worker, page }: { worker: LiveWorker; page: GooglePage<Status> }) {
  const { client, words, description, kept } = page;
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<Problem>();
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(() => {
    callDirect<Status>(worker, "status").then(
      (s) => {
        setStatus(s);
        setProblem(undefined);
        void kept?.put(worker.id, s);
      },
      (e) => setProblem(problemOf(e)),
    );
  }, [worker, kept]);
  useEffect(() => {
    void kept?.get(worker.id).then((s) => s && setStatus((now) => now ?? s));
    refresh();
  }, [worker, kept, refresh]);

  if (!status && !problem) return <Message text="Opening…" />;
  if (!status && problem?.signIn) return <Message text={problem.text} action={{ label: "Sign in", run: refresh }} />;
  const content = status && page.content(worker, status, () => setSettings(true));
  if (content && !settings) return content;
  return (
    <div className="text-body">
      <Header onDone={content ? () => setSettings(false) : undefined} />
      <main className="mx-auto max-w-2xl px-gutter py-4">
        <p>{description}</p>
        <GoogleSetup worker={worker} client={client} words={words} account={status && page.account(status)} problem={problem?.text} onChange={refresh} onSignedOut={kept && (() => kept.clear(worker))} />
      </main>
    </div>
  );
}

type SetupProps = { worker: LiveWorker; client: GoogleClient; account?: string; problem?: string; words: GoogleWords; onChange: () => void; onSignedOut?: () => unknown };

/**
 * The app's Google sign-in: where it stands (worker.oauth(client)) and the one next step. `account`: who is signed in,
 * as the app's backend says; `problem`: why the backend couldn't say (Google refused, a refresh failed), with Try again.
 * `onChange` after a step that changes it; `onSignedOut` forgets what the page kept.
 */
function GoogleSetup({ worker, client, account, problem: backendProblem, words, onChange, onSignedOut }: SetupProps) {
  const { app, service, api, scope, yours } = words;
  const [state, setState] = useState<OAuthState<GoogleClient>>();
  const [stepProblem, setProblem] = useState<string>();
  const problem = stepProblem ?? backendProblem;
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const load = useCallback(() => {
    worker.oauth(client).then(setState, (e) => setProblem(errorText(e)));
  }, [worker, client]);
  useEffect(load, [load]);
  // A step's own problem is retried by its button; a backend's, or a sign-in state that didn't load (the host away), here.
  const retry = () => {
    setProblem(undefined);
    if (!state) load();
    onChange();
  };
  const problemLine = problem && (
    <ErrorLine className="text-meta">
      {problem}
      {(!stepProblem || !state) && (
        <>
          {" "}
          <button type="button" className="underline underline-offset-2" onClick={retry}>
            Try again
          </button>
        </>
      )}
    </ErrorLine>
  );
  const step = (work: () => Promise<OAuthState<GoogleClient> | void>, after?: () => unknown) =>
    void work().then(
      async (next) => {
        setProblem(undefined);
        if (next) setState(next);
        await after?.();
        onChange();
      },
      (e) => (e instanceof CloudError && e.code === "declined" ? undefined : setProblem(errorText(e))),
    );

  if (!state) return problem ? <div className="py-3">{problemLine}</div> : <p className="py-3 text-muted-foreground">Opening…</p>;
  if (state.status === "signed-in")
    return (
      <div className="py-3">
        <div className="flex items-center gap-2">
          <p className="flex-1">
            Reading {account ?? "your account"} ({service}, read-only).
          </p>
          <Button variant="ghost" size="sm" onClick={() => step(() => state.signOut(), onSignedOut)}>
            Disconnect
          </Button>
        </div>
        {problemLine}
      </div>
    );
  if (state.status === "needs-client")
    return (
      <section className="flex flex-col gap-2 py-3">
        <h3 className="font-medium">Google OAuth client</h3>
        <p className="text-meta text-muted-foreground">
          In Google Cloud, enable the {api}. Set consent to External and Testing, then add yourself as a test user. Under Credentials, create a Web application OAuth client. {app} requests only {scope}.
        </p>
        <p className="text-meta text-muted-foreground">
          Authorized redirect URI
          <code className="block select-all [overflow-wrap:anywhere]">{state.redirectUri}</code>
        </p>
        <form
          className="flex flex-col gap-2 pt-4"
          onSubmit={(e) => {
            e.preventDefault();
            step(() => state.setClient({ id: id.trim(), secret: secret.trim() }));
          }}
        >
          <Input aria-label="Client ID" placeholder="Client ID" value={id} onChange={(e) => setId(e.target.value)} />
          <Input aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!id.trim() || !secret.trim()}>
            Save client
          </Button>
        </form>
        {problemLine}
      </section>
    );
  const forget = state.forgetClient;
  return (
    <section className="flex flex-col gap-2 py-3">
      <h3 className="font-medium">Sign in to Google</h3>
      <p className="text-meta text-muted-foreground">
        {app} asks only to read {yours}. This tab goes to Google and comes back here.
      </p>
      <Button variant="secondary" className="self-start" onClick={() => step(() => state.signIn())}>
        Sign in with Google
      </Button>
      {state.error && <p className="text-meta text-muted-foreground">{(LAST_TRY[state.error] ?? LAST_TRY.failed)(words)}</p>}
      {forget && (
        <p className="text-meta">
          With your own OAuth client.{" "}
          <button type="button" className="underline underline-offset-2" onClick={() => step(() => forget())}>
            Use another
          </button>
        </p>
      )}
      {problemLine}
    </section>
  );
}
