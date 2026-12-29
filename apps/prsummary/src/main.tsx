// PR Summaries' page: a PR link in, pr-summary's one-page summary out, drawn with its review blocks. GitHub comes
// through Alto's GitHub service (src/github.ts), or a pasted token while Alto has none connected; summaries and the
// token are kept in the person's file on their host (src/store.ts); Claude runs through Alto (src/agent.ts).
import { AppName, useAppName } from "alto-ui/app-name";
import "./styles.css";
import { alto } from "@alto-os/sdk";
import { isRetryable } from "alto-ui/retry";
import { confirm } from "alto-ui";
import { useCanWrite } from "alto-ui/live";
import { useMoveIn } from "alto-ui/move-in";
import { MoveNotes } from "alto-ui/move-notes";
import { ArrowUpRight, GitPullRequest, KeyRound, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ALTO_TOKEN, isUnavailable, routeGithubThroughAlto } from "./github";
import { MOVE_WORDS, moveOf, openStore, sameRef, type Saved, type Store } from "./store";
import { fetchPr, parsePrRef, type PrRef } from "../vendor/src/github";
import { Markdown } from "../vendor/web/src/markdown";

const TOKEN_URL = "https://github.com/settings/personal-access-tokens/new";

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const label = (r: PrRef) => `${r.owner}/${r.repo}#${r.pr}`;

/** GitHub's errors, said as what to do. `viaAlto`: the call went through Alto's GitHub service. */
function githubProblem(e: unknown, ref: PrRef, viaAlto: boolean): string {
  const m = message(e);
  if (viaAlto && /^GitHub 40[34]/.test(m))
    return `GitHub didn't show ${label(ref)} to you through Alto. If it's private, install Alto's GitHub App on ${ref.owner} (Alto Settings → Connections), or check the link.`;
  if (/^GitHub 401/.test(m)) return "GitHub refused the token. Paste a new one under GitHub token.";
  if (/^GitHub 40[34]/.test(m)) return `GitHub didn't show ${label(ref)} to your token. Give the token read access to ${ref.owner}/${ref.repo} (Contents and Pull requests), or check the link.`;
  if (/^GitHub rate limit/.test(m)) return "GitHub's rate limit was reached. Try again in a few minutes.";
  const status = /^GitHub (\d{3}) for /.exec(m)?.[1];
  return status ? `GitHub answered ${status}. Try again.` : m;
}

routeGithubThroughAlto();

const BUTTON = "h-9 shrink-0 rounded-md bg-foreground px-4 text-[13.5px] font-medium text-background hover:opacity-90 disabled:opacity-40";
const QUIET = "h-9 shrink-0 rounded-md border border-border px-3 text-[13.5px] font-medium hover:bg-muted";
const INPUT =
  "h-9 min-w-0 flex-1 rounded-md border border-border bg-background px-3 font-mono text-[13px] outline-none placeholder:font-sans placeholder:text-muted-foreground/70 focus:border-foreground/30 focus:ring-2 focus:ring-ring/30";

function TokenForm({ store, onSaved, onCancel, why }: { store: Store; onSaved: (token: string) => void; onCancel?: () => void; why?: string }) {
  const [value, setValue] = useState("");
  const [problem, setProblem] = useState<string>();
  const [checking, setChecking] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const token = value.trim();
    if (!token) return;
    setChecking(true);
    try {
      const res = await fetch("https://api.github.com/user", { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json" } });
      if (!res.ok) throw new Error(res.status === 401 ? "GitHub doesn't accept this token." : `GitHub answered ${res.status}.`);
      await store.setToken(token);
      onSaved(token);
    } catch (err) {
      setProblem(message(err));
    } finally {
      setChecking(false);
    }
  }
  return (
    <form onSubmit={save} className="mx-auto mt-10 max-w-xl rounded-lg border border-border bg-card p-5" aria-label="GitHub token">
      <h2 className="flex items-center gap-2 text-[15px] font-semibold tracking-tight">
        <KeyRound className="size-4" aria-hidden /> GitHub token
      </h2>
      {why && <p className="mt-1.5 text-[13.5px] leading-relaxed">{why}</p>}
      <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted-foreground">
        Until you connect GitHub in Alto, use your own GitHub token: a{" "}
        <a href={TOKEN_URL} className="text-brand underline underline-offset-2">
          fine-grained token
        </a>{" "}
        with read access to Contents and Pull requests on your repos, or the output of <code className="font-mono">gh auth token</code>. It's kept encrypted in
        this app's file. Signed out, it's kept only until you close the app.
      </p>
      <div className="mt-4 flex gap-2">
        <input type="password" autoComplete="off" aria-label="Token" placeholder="github_pat_…" value={value} onChange={(e) => setValue(e.target.value)} className={INPUT} />
        <button type="submit" disabled={!value.trim() || checking} className={BUTTON}>
          Save
        </button>
        {onCancel && (
          <button type="button" onClick={onCancel} className={QUIET}>
            Cancel
          </button>
        )}
      </div>
      {problem && <p className="mt-2 text-[13px] text-rose-600 dark:text-rose-400">{problem}</p>}
    </form>
  );
}

/** A summary the file didn't take: why, and a way to save it again when that may work. */
type Unsaved = { entry: Saved; replacing?: Saved; why: string; retry: boolean };

/** `onAgain`: none for a viewer, who can't keep a new one. */
function SummaryView({ s, onAgain, busy, unsaved, onSave }: { s: Saved; onAgain?: () => void; busy: boolean; unsaved?: Unsaved; onSave: () => void }) {
  return (
    <article className="mx-auto mt-8 max-w-3xl overflow-hidden rounded-xl border border-border bg-card" data-summary>
      <header className="border-b border-border px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2 font-mono text-[12px] text-muted-foreground">
          <span className="min-w-0 truncate" title={s.ref}>
            {s.ref}
          </span>
          <span className="shrink-0">·</span>
          <span className="shrink-0">{s.headSha.slice(0, 7)}</span>
          <a href={s.url} className="ml-auto flex shrink-0 items-center gap-0.5 font-sans text-[12.5px] hover:text-foreground">
            GitHub <ArrowUpRight className="size-3.5" aria-hidden />
          </a>
        </div>
        <p className="mt-1 text-[15px] leading-snug font-medium">{s.title}</p>
      </header>
      <div className="px-5 py-5 sm:px-6">
        <Markdown key={s.key} text={s.markdown} />
      </div>
      <footer className="flex items-center gap-3 border-t border-border px-5 py-3 text-[12.5px] text-muted-foreground sm:px-6">
        {unsaved ? (
          <span className="text-rose-600 dark:text-rose-400">
            Not saved: {unsaved.why.replace(/\.$/, "")}.{" "}
            {unsaved.retry && (
              <button type="button" onClick={onSave} className="underline underline-offset-2 hover:text-foreground">
                Save again
              </button>
            )}
          </span>
        ) : (
          <span>Written {new Date(s.at).toLocaleString()}</span>
        )}
        {onAgain && (
          <button type="button" onClick={onAgain} disabled={busy} className="ml-auto hover:text-foreground disabled:opacity-40">
            Summarize again
          </button>
        )}
      </footer>
    </article>
  );
}

function App({ store }: { store: Store }) {
  // Whether this person may keep and remove summaries: on a host, as their role says while the page is open.
  const canWrite = useCanWrite(store.worker);
  // A pasted token, the fallback; used only while Alto has no GitHub for this app (`needToken` says why).
  const [token, setToken] = useState("");
  const [needToken, setNeedToken] = useState<string>();
  const [editingToken, setEditingToken] = useState(false);
  const [saved, setSaved] = useState<Saved[]>([]);
  const [read, setRead] = useState(false);
  // What this browser kept from before the file moved to a host goes into it, into the person's own file only.
  const { worker } = store;
  const moved = useMoveIn(read && !!worker?.roles.includes("owner"), () => [moveOf(store, worker!, saved, setSaved)], MOVE_WORDS);
  const [input, setInput] = useState("");
  const [shown, setShown] = useState<string>();
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [unsaved, setUnsaved] = useState<Unsaved>();
  const abort = useRef<AbortController>(undefined);

  useEffect(() => {
    void store.summaries().then((list) => (setSaved(list), setRead(true)), (e: unknown) => setProblem(`Couldn't read your summaries: ${message(e)}`));
    void store.token().then(setToken, () => {});
    return store.watch(setSaved);
  }, [store]);
  const name = useAppName();
  useEffect(() => {
    const title = saved.find((s) => s.key === shown)?.ref ?? name;
    if (title) void alto.setTitle(title).catch(() => {});
  }, [shown, saved, name]);

  // A summary the file refused or never got is still shown, so the run isn't lost; one that may save later can be sent again.
  async function save(entry: Saved, replacing?: Saved) {
    try {
      const list = await store.put(entry, replacing);
      setUnsaved(undefined);
      setSaved(list);
      setShown(list.find((p) => sameRef(p.ref, entry.ref))?.key);
    } catch (e) {
      setUnsaved({ entry, replacing, why: message(e), retry: isRetryable(e) });
      setShown(entry.key);
    }
  }

  async function run(ref: PrRef, again = false) {
    const name = label(ref);
    const existing = saved.find((s) => sameRef(s.ref, name));
    if (existing && !again) {
      setShown(existing.key);
      setProblem(undefined);
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setBusy(name);
    setProblem(undefined);
    setShown(undefined);
    setLog([]);
    const { signal } = controller;
    const log = (line: string) => setLog((prev) => [...prev, line]);
    // Alto's GitHub first; a pasted token only when Alto has none to offer (it then shows Connect GitHub itself).
    let viaAlto = !needToken || !token;
    const read = async () => {
      try {
        return await fetchPr(ref, viaAlto ? ALTO_TOKEN : token, signal);
      } catch (e) {
        signal.throwIfAborted();
        if (!viaAlto || !isUnavailable(e)) throw e;
        viaAlto = false;
        if (!token) {
          setNeedToken("Alto has no GitHub connected for this app. Connect it in Alto Settings → Connections, then summarize again.");
          return;
        }
        setNeedToken("Alto has no GitHub connected for this app, so it uses your pasted token.");
        return fetchPr(ref, token, signal);
      }
    };
    try {
      // Start all three on submit. Only the first bash command has to wait for the interpreter.
      log(`Reading ${name} from GitHub…`);
      const shell = import("just-bash");
      // A missing interpreter would turn every command into another failed tool result for the model.
      void shell.catch(() => controller.abort(new Error("Couldn't finish loading. Check your connection and try again.")));
      const [pr, { runAgent }] = await Promise.all([read(), import("./agent")]);
      signal.throwIfAborted();
      if (!pr) return;
      log(`Read ${Object.keys(pr.files).length} files. Claude is exploring the PR.`);
      const markdown = await runAgent(pr.files, `Summarize ${name}.`, { shell, log, signal });
      signal.throwIfAborted();
      // When the read this summary rests on began: a read started over (the PR changed under it) is newer than the first.
      const entry: Saved = { key: `${name}@${pr.meta.headSha}`, ref: name, ...pr.meta, markdown, at: Date.now(), read: pr.read };
      // A summary of this PR from a read that started later (another window's) is newer than this one: it stays. The
      // one there before this run began never is, whatever the clock said then (store.put).
      await save(entry, existing);
    } catch (e) {
      if (!signal.aborted) setProblem(githubProblem(e, ref, viaAlto));
      else if (signal.reason?.name !== "AbortError") setProblem(message(signal.reason));
    } finally {
      controller.abort();
      setBusy(undefined);
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    let ref: PrRef;
    try {
      ref = parsePrRef(input.trim());
    } catch {
      setProblem("Paste a pull request link (https://github.com/owner/repo/pull/123) or owner/repo#123.");
      return;
    }
    void run(ref);
  }

  const current = unsaved && unsaved.entry.key === shown ? unsaved.entry : saved.find((s) => s.key === shown);

  let body: ReactNode;
  // The token form only when Alto has no GitHub for this app and no token is pasted yet, or to change the token.
  if ((needToken && !token) || editingToken)
    body = (
      <TokenForm
        store={store}
        why={needToken}
        onSaved={(t) => {
          setToken(t);
          setEditingToken(false);
        }}
        onCancel={token || needToken ? () => (setEditingToken(false), setNeedToken(undefined)) : undefined}
      />
    );
  else
    body = (
      <>
        {canWrite ? (
          <form onSubmit={submit} className="mx-auto flex max-w-3xl gap-2" aria-label="Summarize a pull request">
            <input aria-label="Pull request" placeholder="https://github.com/owner/repo/pull/123" value={input} onChange={(e) => setInput(e.target.value)} className={INPUT} />
            <button type="submit" disabled={!!busy || !input.trim()} className={BUTTON}>
              Summarize
            </button>
          </form>
        ) : (
          <p className="mx-auto max-w-3xl text-[13.5px] text-muted-foreground">View only</p>
        )}
        {problem && <p className="mx-auto mt-4 max-w-3xl rounded-md border border-rose-500/20 bg-rose-500/5 px-3 py-2 text-[13px] text-rose-700 dark:text-rose-300">{problem}</p>}
        {busy && (
          <section className="mx-auto mt-6 max-w-3xl rounded-lg border border-border bg-card px-4 py-3" aria-label="Progress">
            <div className="flex items-center gap-3 text-[13.5px]">
              <span className="min-w-0 truncate font-medium" title={busy}>
                Summarizing {busy}
              </span>
              <span className="hidden shrink-0 text-muted-foreground sm:inline">usually 1 to 3 minutes</span>
              <button type="button" onClick={() => abort.current?.abort()} className="ml-auto shrink-0 text-[12.5px] text-muted-foreground hover:text-foreground">
                Stop
              </button>
            </div>
            <pre className="mt-2 max-h-48 overflow-auto font-mono text-[12px] leading-relaxed text-muted-foreground">{log.slice(-12).join("\n")}</pre>
          </section>
        )}
        {current && (
          <SummaryView
            s={current}
            busy={!!busy}
            onAgain={canWrite ? () => void run(parsePrRef(current.ref), true) : undefined}
            unsaved={current === unsaved?.entry ? unsaved : undefined}
            onSave={() => unsaved && void save(unsaved.entry, unsaved.replacing)}
          />
        )}
        {!busy && !current && saved.length > 0 && (
          <section className="mx-auto mt-8 max-w-3xl" aria-label="Summaries">
            <h2 className="mb-2 text-[12.5px] font-medium text-muted-foreground">Summaries</h2>
            <ul className="divide-y divide-border rounded-lg border border-border bg-card">
              {saved.map((s) => (
                <li key={s.key} className="flex items-center gap-3 px-4 py-2.5">
                  <button type="button" onClick={() => setShown(s.key)} className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[13.5px] font-medium">{s.markdown.match(/^# (.+)$/m)?.[1] ?? s.title}</span>
                    <span className="block truncate font-mono text-[12px] text-muted-foreground">{s.ref}</span>
                  </button>
                  {canWrite && (
                    <button
                      type="button"
                      aria-label={`Remove ${s.ref}`}
                      onClick={async () =>
                        (await confirm({ title: `Remove the summary of ${s.ref}?`, text: "A new one means summarizing it again.", action: "Remove" })) &&
                        void store.remove(s.key).then(setSaved, (e: unknown) => setProblem(message(e)))
                      }
                      className="-mr-2 grid size-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
        {!busy && !current && saved.length === 0 && (
          <p className="mx-auto mt-6 max-w-3xl text-[13.5px] leading-relaxed text-muted-foreground">
            {canWrite
              ? "Paste a pull request. Claude reads it (the diff, the files after it and linked issues) and writes one page: what changed, how, and the API changes. It runs on your Anthropic key from Alto Settings → AI & voice."
              : "No summaries yet."}
          </p>
        )}
      </>
    );

  return (
    <div className="min-h-dvh">
      <MoveNotes moved={moved} />
      <header className="sticky top-0 z-10 border-b border-border bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-3xl items-center gap-3 px-4">
          <button type="button" onClick={() => setShown(undefined)} className="flex items-center gap-2 text-[14px] font-semibold tracking-tight">
            <GitPullRequest className="size-4" aria-hidden />
            <AppName />
          </button>
          {needToken && token && !editingToken && (
            <button type="button" onClick={() => setEditingToken(true)} className="ml-auto flex items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
              <KeyRound className="size-3.5" aria-hidden /> GitHub token
            </button>
          )}
        </div>
      </header>
      <main className="px-4 pt-8 pb-16">{body}</main>
    </div>
  );
}

const root = createRoot(document.getElementById("root")!);
openStore().then(
  (store) => root.render(<App store={store} />),
  (e: unknown) => root.render(<p className="mx-auto mt-16 max-w-md px-4 text-center text-[13.5px] text-muted-foreground">Your summaries can't be opened right now: {message(e)}</p>),
);
