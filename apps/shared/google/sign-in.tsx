// Signing in to Google from an app's page, the one way for every app that reads Google (Mail, Calendar): the host's
// sign-in (liveWorker.oauth(client), with the app's client definition). The page never sees a code or a
// token: Google sends the code to the host, which hands it to the app's file, which redeems it and keeps the tokens.
import { CloudError, type LiveWorker, type OAuthClient, type OAuthState } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { Bar, ErrorLine, Icon, TextField } from "alto-ui/kit";
import { GoogleLogo } from "alto-ui/kit/logos";
import { onPageBack } from "alto-ui/on-page-away";
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import { callDirect, problemOf, type Problem } from "../direct";
import { openAppFile } from "../open-file";
import { ProblemButton } from "../problem-button";
import "./sign-in.css";

/** How the app says what it reads. */
interface GoogleWords {
  /** The app ("Mail"). */
  app: string;
  /** What it reads ("Gmail"). */
  service: string;
  /** The Google API to turn on for one's own client ("Gmail API"). */
  api: string;
  /** What it asks for besides, later and apart, and when ("once you let it change events"). */
  later?: { client: OAuthClient; when: string };
  /** The person's data, in words ("your mail"). */
  yours: string;
}

type GoogleClient = OAuthClient & { clientSecret: string };
type OAuthError = NonNullable<Extract<OAuthState, { status: "signed-out" }>["error"]>;

const LAST_TRY: Record<OAuthError, (w: GoogleWords, own: boolean) => string> = {
  denied: () => "Google sign-in was cancelled.",
  scope: (w) => `Google didn't give access to ${w.service}: sign in again and leave its box ticked on Google's consent screen.`,
  refused: (w, own) => `Google refused ${w.app}'s sign-in. Sign in again. If that doesn't help, ${own ? "check your OAuth client in Google Cloud or use another" : "the app's maker has to repair it"}.`,
  failed: () => "Google sign-in didn't finish. Try again.",
};

type GooglePage<Status> = {
  client: GoogleClient;
  words: GoogleWords;
  description: ReactElement;
  account: (status: Status) => string | undefined;
  kept?: {
    get(id: string): Promise<Status | undefined>;
    put(id: string, status: Status): Promise<void>;
    clear(worker: LiveWorker): Promise<unknown>;
  };
  /** For an app that reads several accounts: those its backend says are signed in, each under the names of its sign-ins. */
  several?: {
    of: (status: Status) => { accounts: GoogleSignedIn[]; waiting?: string };
    /** The name to sign another one in under. */
    add: (worker: LiveWorker) => Promise<string>;
    /** These were signed out. */
    forget: (worker: LiveWorker, names: string[]) => Promise<unknown>;
  };
  /** The app itself, or null while there is nothing to show without a sign-in. `shown`: it was there already. */
  content: (worker: LiveWorker, status: Status, onSettings: () => void, shown: boolean) => ReactElement | null;
};
/** An account, and the names its sign-ins are kept under (OAuthClient's `account`; "" for the one without). `ended`: its sign-in is over. `writes`: one of them may change what is there. */
type GoogleSignedIn = { names: string[]; address: string; problem?: string; ended?: boolean; writes?: boolean };

export async function openGoogleApp<Status>(page: GooglePage<Status>) {
  const { app } = page.words;
  const { worker, problem } = await openAppFile(app, `Open ${app} from Alto's Home.`);
  if (!worker) return <Message text={problem ?? ""} action={{ label: "Try again", run: () => location.reload() }} />;
  return <App worker={worker} page={page} />;
}

type Action = { label: string; run: () => void };

export function GoogleBar({ children, action }: { children?: ReactNode; action?: Action }) {
  return (
    <Bar
      left={
        <>
          <h1 className="pill is-words"><img src="/icon.svg" alt="" /><span><AppName /></span></h1>
          {children}
        </>
      }
      right={action && <button className="pill is-words" onClick={action.run}><span>{action.label}</span></button>}
    />
  );
}

/** A page of words, with its way on when it's a problem (`action`). */
function Message({ text, action }: { text: string; action?: Action }) {
  return (
    <>
      <GoogleBar />
      <main className="alone">
        <p>{text}</p>
        {action && <button className="solid-btn" onClick={action.run}>{action.label}</button>}
      </main>
    </>
  );
}

function App<Status>({ worker, page }: { worker: LiveWorker; page: GooglePage<Status> }) {
  const { client, words, description, kept, several } = page;
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<Problem>();
  const [settings, setSettings] = useState(false);
  const shown = useRef(false);
  const lastAsked = useRef(0);
  const refresh = useCallback(() => {
    const turn = ++lastAsked.current;
    callDirect<Status>(worker, "status").then(
      (s) => {
        if (turn !== lastAsked.current) return;
        setStatus((was) => (JSON.stringify(was) === JSON.stringify(s) ? was : s));
        setProblem(undefined);
        void kept?.put(worker.id, s);
      },
      (e) => turn === lastAsked.current && setProblem(problemOf(e)),
    );
  }, [worker, kept]);
  useEffect(() => {
    void kept?.get(worker.id).then((s) => s && setStatus((now) => now ?? s));
    refresh();
  }, [worker, kept, refresh]);
  // One of several accounts may have been signed in again, or signed out, in another tab.
  useEffect(() => (several ? onPageBack(refresh) : undefined), [several, refresh]);

  if (!status && !problem) return <Message text="Opening…" />;
  if (!status && problem?.signIn) return <Message text={problem.text} action={{ label: "Sign in", run: refresh }} />;
  // Several accounts are asked again as their page opens: a sign-in may have ended. One account's setup asks the host itself.
  const content = status && page.content(worker, status, () => (setSettings(true), several && refresh()), shown.current);
  // Once the accounts page took its place, nothing of it is left to keep.
  shown.current = !!content && !settings;
  if (content && !settings) return content;
  const accounts = (several && status && several.of(status).accounts) ?? [];
  return (
    <>
      <GoogleBar action={content ? { label: "Done", run: () => setSettings(false) } : undefined} />
      <main className="google-page">
        <div className="google-setup">
          <p>{description}</p>
          {several && status && accounts.some((a) => !a.ended) ? (
            <GoogleAccounts worker={worker} client={client} words={words} {...several.of(status)} several={several} problem={problem} onChange={refresh} />
          ) : (
            <>
              {several && accounts.length > 0 && <EndedAccounts worker={worker} client={client} accounts={accounts} forget={several.forget} onChange={refresh} />}
              <GoogleSetup worker={worker} client={client} words={words} account={status && page.account(status)} problem={problem} onChange={refresh} onSignedOut={several ? () => several.forget(worker, [""]) : kept && (() => kept.clear(worker))} />
            </>
          )}
        </div>
      </main>
    </>
  );
}

const under = <C extends OAuthClient>(client: C, name: string): C => (name ? { ...client, account: name } : client);

/**
 * Takes the tab to Google, to sign in under `name`: as `address`, or with none as whoever the person picks. False: there
 * is nothing to sign in to now, as the OAuth client is gone.
 */
export async function signInUnder(worker: LiveWorker, client: OAuthClient, name: string, address?: string): Promise<boolean> {
  // Google would go on with the account it knows from the last time.
  const state = await worker.oauth({ ...under(client, name), params: { ...client.params, ...(address === undefined ? { prompt: "select_account consent" } : { login_hint: address }) } });
  if (state.status !== "signed-out") return false;
  await state.signIn();
  return true;
}

/** Ends each of an account's sign-ins, and has the app forget it. */
async function disconnect(worker: LiveWorker, client: GoogleClient, { names }: GoogleSignedIn, forget: (worker: LiveWorker, names: string[]) => Promise<unknown>) {
  for (const name of names) {
    const state = await worker.oauth(under(client, name));
    if (state.status !== "needs-client") await state.signOut?.();
  }
  await forget(worker, names);
}

function Disconnect({ address, disabled, onClick }: { address: string; disabled: boolean; onClick: () => void }) {
  return (
    <button className="tb is-danger" disabled={disabled} aria-label={`Disconnect ${address}`} onClick={onClick}>
      Disconnect
    </button>
  );
}

const endedWords = (address: string) => `Google’s sign-in for ${address} has ended.`;

/** Over the setup, where no account is signed in any more: those that were. */
function EndedAccounts({ worker, client, accounts, forget, onChange }: { worker: LiveWorker; client: GoogleClient; accounts: GoogleSignedIn[]; forget: (worker: LiveWorker, names: string[]) => Promise<unknown>; onChange: () => void }) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const end = (account: GoogleSignedIn) => {
    setBusy(true);
    setProblem(undefined);
    void disconnect(worker, client, account, forget)
      .catch((e) => setProblem(errorText(e)))
      .finally(() => (setBusy(false), onChange()));
  };
  return (
    <div className="card">
      {accounts.map((account) => (
        <div key={account.address} className="google-account">
          <p>{endedWords(account.address)}</p>
          <Disconnect address={account.address} disabled={busy} onClick={() => end(account)} />
        </div>
      ))}
      {problem && <ErrorLine>{problem}</ErrorLine>}
    </div>
  );
}

/** The accounts signed in, each with its way out, and the way to one more. */
function GoogleAccounts({ worker, client, words, accounts, waiting, several, problem: backendProblem, onChange }: {
  worker: LiveWorker;
  client: GoogleClient;
  words: GoogleWords;
  accounts: GoogleSignedIn[];
  waiting?: string;
  several: Pick<NonNullable<GooglePage<unknown>["several"]>, "add" | "forget">;
  problem?: Problem;
  onChange: () => void;
}) {
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // How the last try to add one ended is told here, once.
  useEffect(() => {
    if (waiting === undefined) return;
    worker.oauth(under(client, waiting)).then((state) => state.status === "signed-out" && state.error && setProblem(LAST_TRY[state.error](words, !!state.forgetClient)), () => {});
  }, [worker, client, words, waiting]);
  const step = (work: () => Promise<unknown>) => {
    setBusy(true);
    setProblem(undefined);
    void work()
      .catch((e) => !(e instanceof CloudError && e.code === "declined") && setProblem(errorText(e)))
      .finally(() => (setBusy(false), onChange()));
  };
  const add = async (address?: string) => void (await signInUnder(worker, client, await several.add(worker), address));
  return (
    <div className="card">
      {accounts.map((account) => (
        <div key={account.address} className="google-account">
          <p>
            {account.ended ? endedWords(account.address) : account.writes ? `Reading and changing ${account.address} (${words.service}).` : `Reading ${account.address} (${words.service}, read-only).`}
            {account.problem && <> {account.problem}</>}
          </p>
          {account.ended && (
            <button className="tb" disabled={busy} aria-label={`Sign in to ${account.address} again`} onClick={() => step(() => add(account.address))}>
              Sign in again
            </button>
          )}
          <Disconnect address={account.address} disabled={busy} onClick={() => step(() => disconnect(worker, client, account, several.forget))} />
        </div>
      ))}
      <button className="muted-btn" disabled={busy} onClick={() => step(() => add())}>
        <Icon name={GoogleLogo} />
        Add another account
      </button>
      {problem && problem !== backendProblem?.text && <ErrorLine>{problem}</ErrorLine>}
      {backendProblem && (
        <>
          <ErrorLine>{backendProblem.text}</ErrorLine>
          <ProblemButton problem={backendProblem} disabled={busy} onRetry={() => (setProblem((own) => (own === backendProblem.text ? undefined : own)), onChange())} />
        </>
      )}
    </div>
  );
}

/** Google's scopes by their short names, as its console lists them. */
const namesOf = (scopes: readonly string[]) => scopes.map((s) => s.replace("https://www.googleapis.com/auth/", "")).join(", ");

type SetupProps = { worker: LiveWorker; client: GoogleClient; account?: string; problem?: Problem; words: GoogleWords; onChange: () => void; onSignedOut?: () => unknown };

/**
 * The app's Google sign-in: where it stands (worker.oauth(client)) and the one next step. `account`: who is signed in,
 * as the app's backend says; `problem`: why the backend couldn't say (Google refused, a refresh failed), with its way on.
 * `onChange` after a step that changes it; `onSignedOut` forgets what the page kept.
 */
function GoogleSetup({ worker, client, account, problem: backendProblem, words, onChange, onSignedOut }: SetupProps) {
  const { service, api, later, yours } = words;
  const [state, setState] = useState<OAuthState<GoogleClient>>();
  const [stepProblem, setProblem] = useState<Problem>();
  const problem = stepProblem ?? backendProblem;
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const load = useCallback(() => {
    worker.oauth(client).then(setState, (e) => setProblem(problemOf(e)));
  }, [worker, client]);
  useEffect(load, [load]);
  // A step's own problem is retried by its button; a backend's, or a sign-in state that didn't load (the host away), here.
  const retry = () => {
    setProblem(undefined);
    if (!state) load();
    onChange();
  };
  const problemLine = problem && (
    <>
      <ErrorLine>{problem.text}</ErrorLine>
      {(!stepProblem || !state) && <ProblemButton problem={problem} onRetry={retry} />}
    </>
  );
  const step = (work: () => Promise<OAuthState<GoogleClient> | void>, after?: () => unknown) =>
    void work().then(
      async (next) => {
        setProblem(undefined);
        if (next) setState(next);
        await after?.();
        onChange();
      },
      (e) => (e instanceof CloudError && e.code === "declined" ? undefined : setProblem(problemOf(e))),
    );

  if (!state) return problemLine || <p>Opening…</p>;
  if (state.status === "signed-in")
    return (
      <div className="card">
        <div className="google-account">
          <p>
            Reading {account ?? "your account"} ({service}, read-only).
          </p>
          <button className="tb is-danger" onClick={() => step(() => state.signOut(), onSignedOut)}>
            Disconnect
          </button>
        </div>
        {problemLine}
      </div>
    );
  if (state.status === "needs-client")
    return (
      <section className="card">
        <h2>Google OAuth client</h2>
        <p>
          In Google Cloud, enable the {api}. Set consent to External and Testing, then add yourself as a test user. Under Credentials, create a Web application OAuth client. <AppName /> requests only {namesOf(client.scopes)}
          {later && `, and ${namesOf(later.client.scopes.filter((s) => !client.scopes.includes(s)))} ${later.when}`}.
        </p>
        <p>
          Authorized redirect URI
          <code>{state.redirectUri}</code>
        </p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            step(() => state.setClient({ id: id.trim(), secret: secret.trim() }));
          }}
        >
          <TextField label="Client ID" placeholder="Client ID" value={id} onChange={(e) => setId(e.target.value)} />
          <TextField label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
          <button type="submit" className="solid-btn" disabled={!id.trim() || !secret.trim()}>
            Save client
          </button>
        </form>
        {problemLine}
      </section>
    );
  const forget = state.forgetClient;
  const remove = state.signOut;
  return (
    <section className="card">
      <h2>Sign in to Google</h2>
      <p>
        <AppName /> asks only to read {yours}. This tab goes to Google and comes back here.
      </p>
      <button className="solid-btn" onClick={() => step(() => state.signIn())}>
        <Icon name={GoogleLogo} />
        Sign in with Google
      </button>
      {state.error && (
        <ErrorLine>
          {(LAST_TRY[state.error] ?? LAST_TRY.failed)(words, !!forget)}
          {remove && (
            <>
              {" "}
              <button type="button" className="tb" onClick={() => step(() => remove(), onSignedOut)}>
                Remove the old sign-in
              </button>
            </>
          )}
        </ErrorLine>
      )}
      {forget && (
        <p>
          With your own OAuth client.{" "}
          <button type="button" className="tb" onClick={() => step(() => forget())}>
            Use another
          </button>
        </p>
      )}
      {problemLine}
    </section>
  );
}
