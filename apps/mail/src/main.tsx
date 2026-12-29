// Mail's page: your mail, read-only. Folders and labels, a list, a search, and the message you open with its thread.
// Everything comes from this app's LiveWorker (backend/src/index.ts), called straight from this page (../../shared/direct.ts), which reads your Gmail through its publisher's
// Google OAuth client or your own; this page never sees a token. Sign in with Google is the host's
// (apps/shared/google/sign-in.tsx: liveWorker.oauth(gmail)). Nothing here sends, archives, labels
// or marks mail read. What was shown is kept on this device too (kept.ts), so it opens offline.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { Button, Input } from "alto-ui";
import { GoogleSetup, type GoogleWords } from "../../shared/google/sign-in";
import { gmail } from "../../shared/google/clients";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { ago } from "alto-ui/ago";
import { Boundary } from "alto-ui/boundary";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Kept, MailFolder, MailList, MailMessage, MailSummary, Status } from "../backend/src/index";
import { keptClear, keptGet, keptPut } from "./kept";
import { safeMailHtml } from "./safe-html";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
/** A list's first page, and each Show more's (at most the backend's 50: each message is a Gmail read). */
const PAGE = 25;
const MORE = 50;

const shortDate = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : d.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(d.getFullYear() !== today.getFullYear() && { year: "numeric" }) });
};
const fullDate = (iso?: string) => (iso && !Number.isNaN(Date.parse(iso)) ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "");
/** "Ann Lee <ann@x.com>" → "Ann Lee". */
const nameOf = (from: string) => from.replace(/<[^>]*>/, "").replace(/"/g, "").trim() || from;

/** System labels worth a word; a user label's id (Label_123) says nothing, so it isn't shown. */
const LABEL_NAMES: Record<string, string> = { IMPORTANT: "Important", STARRED: "Starred", CATEGORY_PROMOTIONS: "Promotions", CATEGORY_SOCIAL: "Social", CATEGORY_UPDATES: "Updates", CATEGORY_FORUMS: "Forums", SENT: "Sent", DRAFT: "Draft" };

// ---- A message's body

/** An email as the text that came with it. */
const Words = ({ text }: { text?: string }) => <pre className="whitespace-pre-wrap font-sans text-body [overflow-wrap:anywhere]">{text || "(No text)"}</pre>;

/** The email's HTML in a shadow root: its styles stay inside, and nothing in it can load or run (safe-html.ts). Its text, where the HTML shows nothing. */
function MailHtml({ html, text }: { html: string; text?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState(0);
  const [empty, setEmpty] = useState(false);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const safe = safeMailHtml(html);
    setEmpty(!safe);
    setBlocked(safe?.blocked ?? 0);
    if (!safe) return root.replaceChildren();
    const style = document.createElement("style");
    style.textContent = ":host{display:block;color:#111;background:#fff;font:14px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}.mail-body{padding:16px;overflow-x:auto}img{max-width:100%;height:auto}table{max-width:100%}";
    const body = document.createElement("div");
    body.className = "mail-body";
    body.append(safe.body);
    root.replaceChildren(style, body);
  }, [html]);
  return (
    <>
      {blocked > 0 && <p className="px-1 pb-2 text-meta text-muted-foreground">{blocked === 1 ? "1 image or style wasn't loaded" : `${blocked} images or styles weren't loaded`}, so the sender can't see you opened it.</p>}
      {empty && <Words text={text} />}
      {/* contain:paint keeps the email's position:fixed boxes inside. On a light-DOM wrapper: the email's own CSS can
          restyle the host (:host, !important) but never its ancestors. */}
      <div className="[contain:paint]" hidden={empty}>
        <div ref={ref} className="overflow-hidden rounded-lg border" />
      </div>
    </>
  );
}

function MessageBody({ message }: { message: MailMessage }) {
  const [asText, setAsText] = useState(!message.html);
  return (
    <div>
      {message.html && (
        <div className="flex justify-end pb-1">
          <Button variant="ghost" size="sm" onClick={() => setAsText(!asText)}>
            {asText ? "Show formatted" : "Show plain text"}
          </Button>
        </div>
      )}
      {asText || !message.html ? (
        <Words text={message.text} />
      ) : (
        <Boundary of={message.html} instead={<Words text={message.text} />}>
          <MailHtml html={message.html} text={message.text} />
        </Boundary>
      )}
      {message.attachments.length > 0 && (
        <ul className="pt-3 text-meta text-muted-foreground">
          {message.attachments.map((a, i) => (
            <li key={i}>
              {a.filename}
              {a.size ? ` · ${Math.max(1, Math.round(a.size / 1024))} KB` : ""}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ---- One message and its thread

function useMessage(worker: LiveWorker, id: string | undefined) {
  const [shown, setShown] = useState<{ id: string; message: MailMessage; at: number; stale?: string }>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    if (!id) return;
    let live = true;
    setProblem(undefined);
    void keptGet<{ message: MailMessage; at: number }>(worker.id, `message:${id}`).then((k) => live && k && setShown((s) => (s?.id === id ? s : { id, ...k })));
    callDirect<Kept<{ message: MailMessage }>>(worker, "message", id)
      .then((r) => {
        if (!live) return;
        setShown({ id, message: r.message, at: r.at, ...(r.stale && { stale: r.stale }) });
        void keptPut(worker.id, `message:${id}`, { message: r.message, at: r.at });
      })
      .catch((e) => live && setProblem(errorText(e)));
    return () => {
      live = false;
    };
  }, [worker, id]);
  return { message: shown?.id === id ? shown : undefined, problem };
}

function Reader({ worker, id, onOpen, onBack }: { worker: LiveWorker; id: string; onOpen: (id: string) => void; onBack: () => void }) {
  const { message: shown, problem } = useMessage(worker, id);
  const m = shown?.message;
  return (
    <article className="min-w-0 flex-1 overflow-y-auto px-gutter pb-10">
      <div className="sticky top-0 z-[1] flex items-center gap-2 bg-background py-2 md:hidden">
        <Button variant="ghost" size="sm" onClick={onBack}>
          Back
        </Button>
      </div>
      {!m && <p className="py-6 text-center text-muted-foreground">{problem ?? "Opening…"}</p>}
      {m && (
        <>
          <h2 className="pt-4 text-title [overflow-wrap:anywhere]">{m.subject || "(No subject)"}</h2>
          <div className="py-3 text-meta text-muted-foreground">
            <p className="text-body text-foreground">{m.from}</p>
            {m.to && <p>To {m.to}</p>}
            {m.cc && <p>Cc {m.cc}</p>}
            <p>
              {fullDate(m.date)}
              {m.account && ` · ${m.account}`}
              {m.url && (
                <>
                  {" · "}
                  <a className="underline underline-offset-2" href={m.url} target="_blank" rel="noopener noreferrer">
                    Open in {m.id.startsWith("microsoft") ? "Outlook" : "Gmail"}
                  </a>
                </>
              )}
            </p>
            {shown.stale && <p className="text-destructive">Last updated {ago(shown.at)}. {shown.stale}</p>}
          </div>
          <MessageBody key={m.id} message={m} />
          {m.thread.length > 1 && (
            <section className="pt-6">
              <h3 className="pb-1 text-meta font-medium text-muted-foreground">This thread ({m.thread.length})</h3>
              {m.thread.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`block w-full border-b py-2 text-left ${t.id === m.id ? "font-medium" : "hover:bg-muted"}`}
                  onClick={() => t.id !== m.id && onOpen(t.id)}
                  aria-current={t.id === m.id}
                >
                  <span className="flex gap-2 text-meta">
                    <span className="min-w-0 flex-1 truncate">{nameOf(t.from)}</span>
                    <span className="text-muted-foreground">{shortDate(t.date)}</span>
                  </span>
                  <span className="block truncate text-meta text-muted-foreground">{t.snippet}</span>
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </article>
  );
}

// ---- The list

function Row({ m, open, onOpen }: { m: MailSummary; open: boolean; onOpen: () => void }) {
  const labels = (m.labels ?? []).map((l) => LABEL_NAMES[l]).filter(Boolean);
  return (
    <button type="button" onClick={onOpen} aria-current={open} className={`block w-full border-b px-gutter py-2.5 text-left ${open ? "bg-muted" : "hover:bg-muted/60"}`}>
      <span className="flex items-baseline gap-2">
        <span className={`min-w-0 flex-1 truncate ${m.unread ? "font-semibold" : ""}`}>{nameOf(m.from)}</span>
        <span className="shrink-0 text-meta text-muted-foreground">{shortDate(m.date)}</span>
      </span>
      <span className={`block truncate ${m.unread ? "font-medium" : ""}`}>{m.subject || "(No subject)"}</span>
      <span className="block truncate text-meta text-muted-foreground">
        {labels.length > 0 && <span className="pr-1">{labels.join(" · ")}:</span>}
        {m.snippet}
      </span>
    </button>
  );
}

function Mailbox({ worker, status, onSettings }: { worker: LiveWorker; status: Status; onSettings: () => void }) {
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [query, setQuery] = useState("in:inbox");
  const [typed, setTyped] = useState("");
  const [list, setList] = useState<Kept<MailList> & { query: string }>();
  const [problem, setProblem] = useState<Problem>();
  /** Bumped by Sign in / Try again: the list is read again through the effect, so a later read cancels it. */
  const [again, setAgain] = useState(0);
  const [open, setOpen] = useState<string>();
  const [loading, setLoading] = useState(false);
  /** Show more's read in flight, by number: a new list read drops it, so it can't touch another folder's list. */
  const [moreLoading, setMoreLoading] = useState(false);
  const moreRead = useRef(0);

  useEffect(() => {
    void keptGet<MailFolder[]>(worker.id, "folders").then((f) => f && setFolders((now) => (now.length ? now : f)));
    callDirect<MailFolder[]>(worker, "folders").then(
      (f) => {
        setFolders(f);
        void keptPut(worker.id, "folders", f);
      },
      () => undefined,
    );
  }, [worker]);

  const load = useCallback(
    (q: string) => {
      let live = true;
      setLoading(true);
      setProblem(undefined);
      moreRead.current++;
      setMoreLoading(false);
      void keptGet<Kept<MailList>>(worker.id, `list:${q}`).then((k) => live && k && setList((now) => (now?.query === q ? now : { ...k, query: q })));
      callDirect<Kept<MailList>>(worker, "list", q, { limit: PAGE })
        .then((r) => {
          if (!live) return;
          setList({ ...r, query: q });
          void keptPut(worker.id, `list:${q}`, r);
        })
        .catch((e) => live && setProblem(problemOf(e)))
        .finally(() => live && setLoading(false));
      return () => {
        live = false;
      };
    },
    [worker],
  );
  useEffect(() => load(query), [load, query, again]);

  /** The next page, after the list shown; once, even pressed twice. */
  function showMore(q: string, after: string) {
    const mine = ++moreRead.current;
    setMoreLoading(true);
    callDirect<Kept<MailList>>(worker, "list", q, { limit: MORE, after })
      .then((r) => mine === moreRead.current && setList((now) => (now?.query === q && now.after === after ? { ...r, query: q, messages: [...now.messages, ...r.messages] } : now)))
      .catch((e) => mine === moreRead.current && setProblem(problemOf(e)))
      .finally(() => mine === moreRead.current && setMoreLoading(false));
  }

  function search(e: FormEvent) {
    e.preventDefault();
    setQuery(typed.trim());
    setOpen(undefined);
  }

  const shown = list?.query === query ? list : undefined;
  const after = shown?.after;
  return (
    <div className="flex h-dvh flex-col text-body">
      <header className="flex h-bar shrink-0 items-center gap-2 border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
        <form className="ml-auto flex max-w-md flex-1 items-center gap-1" onSubmit={search} role="search">
          <Input aria-label="Search mail" placeholder="Search mail" value={typed} className="h-control flex-1" onChange={(e) => setTyped(e.target.value)} />
        </form>
        <Button variant="ghost" size="sm" onClick={onSettings}>
          Account
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <nav aria-label="Folders and labels" className="hidden w-44 shrink-0 overflow-y-auto border-r py-2 lg:block">
          {folders.map((f) => (
            <button
              key={f.id}
              type="button"
              aria-current={f.query === query}
              className={`block w-full truncate px-gutter py-1.5 text-left ${f.query === query ? "bg-muted font-medium" : "hover:bg-muted/60"}`}
              onClick={() => {
                setQuery(f.query);
                setTyped("");
                setOpen(undefined);
              }}
            >
              {f.name}
            </button>
          ))}
        </nav>
        <section aria-label="Messages" className={`min-w-0 overflow-y-auto border-r md:w-96 md:shrink-0 ${open ? "hidden md:block" : "flex-1 md:flex-none"}`}>
          <div className="flex gap-1 overflow-x-auto border-b px-gutter py-1.5 lg:hidden">
            {folders.map((f) => (
              <Button key={f.id} variant={f.query === query ? "secondary" : "ghost"} size="sm" onClick={() => (setQuery(f.query), setTyped(""), setOpen(undefined))}>
                {f.name}
              </Button>
            ))}
          </div>
          {(problem || shown?.stale) && <p className="px-gutter py-2 text-meta text-destructive">{shown ? `Last updated ${ago(shown.at)}. ` : ""}{problem?.text ?? shown?.stale}</p>}
          {problem && (
            <div className="px-gutter pb-2">
              <Button variant={problem.signIn ? "default" : "ghost"} size="sm" disabled={loading} onClick={() => setAgain((n) => n + 1)}>
                {problem.signIn ? "Sign in" : "Try again"}
              </Button>
            </div>
          )}
          {shown?.skipped?.map((s) => (
            <p key={s.account} className="px-gutter py-1 text-meta text-muted-foreground">
              {s.account}: {s.error}
            </p>
          ))}
          {shown?.messages.map((m) => <Row key={m.id} m={m} open={m.id === open} onOpen={() => setOpen(m.id)} />)}
          {shown && !shown.messages.length && <p className="py-6 text-center text-muted-foreground">Nothing here.</p>}
          {!shown && !problem && <p className="py-6 text-center text-muted-foreground">Loading…</p>}
          {after && (
            <div className="p-3 text-center">
              <Button variant="ghost" size="sm" disabled={loading || moreLoading} onClick={() => showMore(query, after)}>
                Show more
              </Button>
            </div>
          )}
          <p className="px-gutter py-3 text-meta text-muted-foreground">
            {`${status.accounts?.[0]?.account ?? "Gmail"}, read-only.`}
          </p>
        </section>
        {open ? <Reader worker={worker} id={open} onOpen={setOpen} onBack={() => setOpen(undefined)} /> : <div className="hidden flex-1 items-center justify-center text-muted-foreground md:flex">Pick a message.</div>}
      </div>
    </div>
  );
}

// ---- Accounts: Gmail, through the publisher's Google OAuth client or your own

const WORDS: GoogleWords = { app: "Mail", service: "Gmail", api: "Gmail API", scope: "gmail.readonly", yours: "your mail" };

function Accounts({ worker, status, problem, onChange, onDone }: { worker: LiveWorker; status: Status; problem?: string; onChange: () => void; onDone?: () => void }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
        {onDone && (
          <Button className="ml-auto" variant="ghost" size="sm" onClick={onDone}>
            Done
          </Button>
        )}
      </header>
      <main className="mx-auto max-w-2xl px-gutter py-4">
        <p>Mail has read-only access to Gmail.</p>
        <GoogleSetup worker={worker} client={gmail} {...(status.accounts?.[0] && { account: status.accounts[0].account })} {...(problem && { problem })} words={WORDS} onChange={onChange} onSignedOut={() => Promise.all([keptClear(), callDirect(worker, "forgetKept")])} />
      </main>
    </div>
  );
}

// ---- The app

function App({ worker }: { worker: LiveWorker }) {
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<Problem>();
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(() => {
    callDirect<Status>(worker, "status").then(
      (s) => {
        setStatus(s);
        setProblem(undefined);
        void keptPut(worker.id, "status", s);
      },
      (e) => setProblem(problemOf(e)),
    );
  }, [worker]);
  useEffect(() => {
    void keptGet<Status>(worker.id, "status").then((s) => s && setStatus((now) => now ?? s));
    refresh();
  }, [refresh]);

  if (!status && !problem) return <Message text="Opening…" />;
  // The host wants its sign-in first: nothing on the page works until then.
  if (!status && problem?.signIn) return <Message text={problem.text} action={{ label: "Sign in", run: refresh }} />;
  // A status that failed (a refresh refused, say) still offers Disconnect, Use another and Try again.
  if (!status || status.source === "none" || settings)
    return <Accounts worker={worker} status={status ?? { source: "none" }} {...(problem && { problem: problem.text })} onChange={refresh} {...(status && status.source !== "none" && { onDone: () => setSettings(false) })} />;
  return <Mailbox worker={worker} status={status} onSettings={() => setSettings(true)} />;
}

/** A page of words, with its way on when it's a problem (`action`). */
function Message({ text, action }: { text: string; action?: { label: string; run: () => void } }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
      </header>
      <p className="px-gutter py-6 text-center text-muted-foreground">{text}</p>
      {action && (
        <div className="flex justify-center">
          <Button onClick={action.run}>{action.label}</Button>
        </div>
      )}
    </div>
  );
}

/** The file Alto opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Mail" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Mail from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open Mail from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) =>
  createRoot(document.getElementById("root")!).render(shown.worker ? <App worker={shown.worker} /> : <Message text={shown.problem ?? ""} action={{ label: "Try again", run: () => location.reload() }} />),
);
