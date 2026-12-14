// Mail's page: your mail, read-only. Folders and labels, a list, a search, and the message you open with its thread.
// Everything comes through this app's LiveWorker (backend/src/index.ts), which reads the host's mail (nomOS) or your
// own Gmail through your own Google OAuth client; this page never sees a sign-in. Nothing here sends, archives, labels
// or marks mail read. What was shown is kept on this device too (kept.ts), so it opens offline.
// Drawn with appos-ui, as nomOS and the Board are.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button, Input } from "appos-ui";
import { ago } from "appos-ui/ago";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { GoogleStatus, Kept, MailFolder, MailList, MailMessage, MailSummary, Status } from "../backend/src/index";
import { keptClear, keptGet, keptPut } from "./kept";
import { safeMailHtml } from "./safe-html";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const PAGE = 25;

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

/** The email's HTML in a shadow root: its styles stay inside, and nothing in it can load or run (safe-html.ts). */
function MailHtml({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [blocked, setBlocked] = useState(0);
  useLayoutEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: "open" });
    const safe = safeMailHtml(html);
    setBlocked(safe.blocked);
    root.innerHTML = `<style>:host{display:block;color:#111;background:#fff;font:14px/1.5 system-ui,sans-serif;overflow-wrap:anywhere}.mail-body{padding:16px;overflow-x:auto}img{max-width:100%;height:auto}table{max-width:100%}</style><div class="mail-body">${safe.html}</div>`;
  }, [html]);
  return (
    <>
      {blocked > 0 && <p className="px-1 pb-2 text-meta text-muted-foreground">{blocked === 1 ? "1 remote image or style wasn't loaded" : `${blocked} remote images or styles weren't loaded`}, so the sender can't see you opened it.</p>}
      <div ref={ref} className="overflow-hidden rounded-lg border" />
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
      {asText || !message.html ? <pre className="whitespace-pre-wrap font-sans text-body [overflow-wrap:anywhere]">{message.text || "(No text)"}</pre> : <MailHtml html={message.html} />}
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
    void keptGet<{ message: MailMessage; at: number }>(`message:${id}`).then((k) => live && k && setShown((s) => (s?.id === id ? s : { id, ...k })));
    worker
      .call<Kept<{ message: MailMessage }>>("message", id)
      .then((r) => {
        if (!live) return;
        setShown({ id, message: r.message, at: r.at, ...(r.stale && { stale: r.stale }) });
        void keptPut(`message:${id}`, { message: r.message, at: r.at });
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
            {shown.stale && <p className="text-destructive">Shown as read {ago(shown.at)}: {shown.stale}</p>}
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
        {labels.length > 0 && <span className="pr-1">{labels.join(" · ")} —</span>}
        {m.snippet}
      </span>
    </button>
  );
}

function Mailbox({ worker, status, onSettings }: { worker: LiveWorker; status: Status; onSettings: () => void }) {
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [query, setQuery] = useState("in:inbox");
  const [typed, setTyped] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [list, setList] = useState<Kept<MailList> & { query: string }>();
  const [problem, setProblem] = useState<string>();
  const [open, setOpen] = useState<string>();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    void keptGet<MailFolder[]>("folders").then((f) => f && setFolders((now) => (now.length ? now : f)));
    worker.call<MailFolder[]>("folders").then(
      (f) => {
        setFolders(f);
        void keptPut("folders", f);
      },
      () => undefined,
    );
  }, [worker]);

  const load = useCallback(
    (q: string, n: number) => {
      let live = true;
      setLoading(true);
      setProblem(undefined);
      void keptGet<Kept<MailList>>(`list:${q}`).then((k) => live && k && setList((now) => (now?.query === q ? now : { ...k, query: q })));
      worker
        .call<Kept<MailList>>("list", q, { limit: n })
        .then((r) => {
          if (!live) return;
          setList({ ...r, query: q });
          void keptPut(`list:${q}`, r);
        })
        .catch((e) => live && setProblem(errorText(e)))
        .finally(() => live && setLoading(false));
      return () => {
        live = false;
      };
    },
    [worker],
  );
  useEffect(() => load(query, limit), [load, query, limit]);

  function search(e: FormEvent) {
    e.preventDefault();
    setLimit(PAGE);
    setQuery(typed.trim());
    setOpen(undefined);
  }

  const shown = list?.query === query ? list : undefined;
  return (
    <div className="flex h-dvh flex-col text-body">
      <header className="flex h-bar shrink-0 items-center gap-2 border-b bg-background px-gutter">
        <h1 className="text-title">Mail</h1>
        <form className="ml-auto flex max-w-md flex-1 items-center gap-1" onSubmit={search} role="search">
          <Input aria-label="Search mail" placeholder="Search mail" value={typed} className="h-control flex-1" onChange={(e) => setTyped(e.target.value)} />
        </form>
        <Button variant="ghost" size="sm" onClick={onSettings}>
          Accounts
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
                setLimit(PAGE);
                setOpen(undefined);
              }}
            >
              {f.name}
            </button>
          ))}
        </nav>
        <section aria-label="Messages" className={`min-w-0 overflow-y-auto border-r md:w-96 md:shrink-0 ${open ? "hidden md:block" : "flex-1 md:flex-none"}`}>
          <div className="flex gap-1 overflow-x-auto border-b px-gutter py-1.5 lg:hidden">
            {folders.slice(0, 5).map((f) => (
              <Button key={f.id} variant={f.query === query ? "secondary" : "ghost"} size="sm" onClick={() => (setQuery(f.query), setTyped(""), setLimit(PAGE), setOpen(undefined))}>
                {f.name}
              </Button>
            ))}
          </div>
          {(problem || shown?.stale) && <p className="px-gutter py-2 text-meta text-destructive">{shown ? `Shown as read ${ago(shown.at)}. ` : ""}{problem ?? shown?.stale}</p>}
          {shown?.skipped?.map((s) => (
            <p key={s.account} className="px-gutter py-1 text-meta text-muted-foreground">
              {s.account}: {s.error}
            </p>
          ))}
          {shown?.messages.map((m) => <Row key={m.id} m={m} open={m.id === open} onOpen={() => setOpen(m.id)} />)}
          {shown && !shown.messages.length && <p className="py-6 text-center text-muted-foreground">Nothing here.</p>}
          {!shown && !problem && <p className="py-6 text-center text-muted-foreground">Loading…</p>}
          {shown?.more && limit < 50 && (
            <div className="p-3 text-center">
              <Button variant="ghost" size="sm" disabled={loading} onClick={() => setLimit(50)}>
                Show more
              </Button>
            </div>
          )}
          <p className="px-gutter py-3 text-meta text-muted-foreground">
            {status.source === "host" ? "Your accounts on this host, read-only." : `${status.google?.account ?? "Gmail"}, read-only.`}
          </p>
        </section>
        {open ? <Reader worker={worker} id={open} onOpen={setOpen} onBack={() => setOpen(undefined)} /> : <div className="hidden flex-1 items-center justify-center text-muted-foreground md:flex">Pick a message.</div>}
      </div>
    </div>
  );
}

// ---- Accounts: the host's, or your own Google OAuth client

function GoogleSetup({ worker, google, onChange }: { worker: LiveWorker; google?: GoogleStatus; onChange: () => void }) {
  const [id, setId] = useState("");
  const [secret, setSecret] = useState("");
  const [address, setAddress] = useState("");
  const [signin, setSignin] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const run = (work: () => Promise<unknown>) =>
    void work().then(
      () => setProblem(undefined),
      (e) => setProblem(errorText(e)),
    );

  if (google?.noVault) return <p className="py-3">This host keeps no secrets for Mail, so it can't hold a Google sign-in here. Open Mail on a host that has mail (nomOS) or one that keeps app secrets (appOS Cloud).</p>;
  if (google?.account)
    return (
      <div className="flex items-center gap-2 py-3">
        <p className="flex-1">Reading {google.account} (Gmail, read-only), with your own OAuth client.</p>
        <Button variant="ghost" size="sm" onClick={() => run(() => worker.call("googleDisconnect").then(() => keptClear()).then(onChange))}>
          Disconnect
        </Button>
      </div>
    );
  return (
    <div className="space-y-4 py-3">
      <section>
        <h3 className="font-medium">1. Your own Google OAuth client</h3>
        <p className="text-meta text-muted-foreground">
          Mail reads Gmail with an OAuth client from your own Google Cloud project, so your mail goes from Google to this file and nowhere else. In Google Cloud: turn on the Gmail API, set up the consent screen
          (External, Testing, yourself as a test user), then Credentials → Create OAuth client ID → Desktop app. Mail asks only for gmail.readonly. The secret is kept sealed in this file.
        </p>
        {google?.client ? (
          <p className="pt-2 text-meta">
            Client {google.client.id.slice(0, 18)}… is set.{" "}
            <button type="button" className="underline underline-offset-2" onClick={() => run(() => worker.call("googleDisconnect").then(onChange))}>
              Use another
            </button>
          </p>
        ) : (
          <form
            className="flex flex-col gap-2 pt-2"
            onSubmit={(e) => {
              e.preventDefault();
              run(() => worker.call("googleClient", id, secret).then(onChange));
            }}
          >
            <Input aria-label="Client ID" placeholder="Client ID (…apps.googleusercontent.com)" value={id} onChange={(e) => setId(e.target.value)} />
            <Input aria-label="Client secret" placeholder="Client secret" type="password" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} />
            <Button type="submit" variant="secondary" disabled={!id.trim() || !secret.trim()}>
              Save client
            </Button>
          </form>
        )}
      </section>
      {google?.client && (
        <section>
          <h3 className="font-medium">2. Sign in to Google</h3>
          <p className="text-meta text-muted-foreground">
            Google sends you back to http://127.0.0.1 after you agree, and that page won't load: that's expected. Copy its whole address from the address bar and paste it here.
          </p>
          <div className="flex flex-col gap-2 pt-2">
            <Button
              variant="secondary"
              onClick={() =>
                run(async () => {
                  const { url } = await worker.call<{ url: string }>("googleStart");
                  setSignin(url);
                  window.open(url, "_blank", "noopener");
                })
              }
            >
              Sign in to Google
            </Button>
            {signin && (
              <p className="text-meta text-muted-foreground">
                Didn't open?{" "}
                <a className="underline underline-offset-2" href={signin} target="_blank" rel="noopener noreferrer">
                  Open Google's sign-in
                </a>
              </p>
            )}
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                run(() => worker.call("googleFinish", address).then(onChange));
              }}
            >
              <Input aria-label="The address Google sent you to" placeholder="http://127.0.0.1/?state=…&code=…" value={address} className="flex-1" onChange={(e) => setAddress(e.target.value)} />
              <Button type="submit" disabled={!address.trim()}>
                Connect
              </Button>
            </form>
          </div>
        </section>
      )}
      {problem && <p className="text-meta text-destructive">{problem}</p>}
    </div>
  );
}

function Accounts({ worker, status, onChange, onDone }: { worker: LiveWorker; status: Status; onChange: () => void; onDone?: () => void }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Mail</h1>
        {onDone && (
          <Button className="ml-auto" variant="ghost" size="sm" onClick={onDone}>
            Done
          </Button>
        )}
      </header>
      <main className="mx-auto max-w-2xl px-gutter py-4">
        {status.source === "host" ? (
          <>
            <p>This host gives Mail the accounts it already reads, read-only. Nothing to set up here.</p>
            <ul className="py-3">
              {status.accounts?.map((a) => (
                <li key={a.account} className="border-b py-2">
                  {a.account} <span className="text-meta text-muted-foreground">{a.kind === "microsoft" ? "Outlook" : a.kind === "google" ? "Gmail" : a.kind}</span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <p>Mail reads your mail, read-only. It never sends, archives, labels or marks anything read.</p>
            <GoogleSetup worker={worker} google={status.google} onChange={onChange} />
          </>
        )}
      </main>
    </div>
  );
}

// ---- The app

function App({ worker }: { worker: LiveWorker }) {
  const [status, setStatus] = useState<Status>();
  const [problem, setProblem] = useState<string>();
  const [settings, setSettings] = useState(false);
  const refresh = useCallback(() => {
    worker.call<Status>("status").then(
      (s) => {
        setStatus(s);
        setProblem(undefined);
        void keptPut("status", s);
      },
      (e) => setProblem(errorText(e)),
    );
  }, [worker]);
  useEffect(() => {
    void keptGet<Status>("status").then((s) => s && setStatus((now) => now ?? s));
    refresh();
  }, [refresh]);

  if (!status) return <Message text={problem ?? "Opening…"} />;
  if (status.source === "none" || settings) return <Accounts worker={worker} status={status} onChange={refresh} {...(status.source !== "none" && { onDone: () => setSettings(false) })} />;
  return <Mailbox worker={worker} status={status} onSettings={() => setSettings(true)} />;
}

function Message({ text }: { text: string }) {
  return (
    <div className="text-body">
      <header className="flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">Mail</h1>
      </header>
      <p className="py-6 text-center text-muted-foreground">{text}</p>
    </div>
  );
}

/** The file appOS opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Mail" }))?.ids[0];
  } catch (e) {
    return { problem: `Open Mail from appOS. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open Mail from appOS's Home." };
  try {
    return { worker: await appos.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(shown.worker ? <App worker={shown.worker} /> : <Message text={shown.problem ?? ""} />));
