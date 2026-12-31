// Mail's page: your mail, read-only. Folders and labels, a list, a search, and the message you open with its thread.
// Everything comes from this app's LiveWorker, called straight from this page, which reads your Gmail through its publisher's
// Google OAuth client or your own; this page never sees a token. Sign in with Google is the host's
// (liveWorker.oauth(gmail)). Nothing here sends, archives, labels
// or marks mail read. What was shown is kept on this device too, so it opens offline.
// Drawn with alto-ui, as nomOS and the Board are.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { Button, Input } from "alto-ui";
import { ErrorLine } from "alto-ui/kit/error-line";
import { openGoogleApp } from "../../shared/google/sign-in";
import { gmail } from "../../shared/google/clients";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { ago } from "alto-ui/ago";
import { useMinute } from "alto-ui/use-minute";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Kept, MailFolder, MailList, MailSummary, Status } from "../backend/src/index";
import { keptClear, keptGet, keptPut } from "./kept";
import { nameOf, Reader, shortDate } from "./reader";

/** A list's first page, and each Show more's (at most the backend's 50: each message is a Gmail read). */
const PAGE = 25;
const MORE = 50;

/** System labels worth a word; a user label's id (Label_123) says nothing, so it isn't shown. */
const LABEL_NAMES: Record<string, string> = { IMPORTANT: "Important", STARRED: "Starred", CATEGORY_PROMOTIONS: "Promotions", CATEGORY_SOCIAL: "Social", CATEGORY_UPDATES: "Updates", CATEGORY_FORUMS: "Forums", SENT: "Sent", DRAFT: "Draft" };

// ---- The list

function Row({ m, open, onOpen }: { m: MailSummary; open: boolean; onOpen: (row: HTMLElement) => void }) {
  const labels = (m.labels ?? []).map((l) => LABEL_NAMES[l]).filter(Boolean);
  return (
    <button type="button" onClick={(e) => onOpen(e.currentTarget)} aria-current={open} className={`block w-full border-b px-gutter py-2.5 text-left ${open ? "bg-muted" : "hover:bg-muted/60"}`}>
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
  useMinute();
  const [folders, setFolders] = useState<MailFolder[]>([]);
  const [query, setQuery] = useState("in:inbox");
  const [typed, setTyped] = useState("");
  const [list, setList] = useState<Kept<MailList> & { query: string }>();
  const [problem, setProblem] = useState<Problem>();
  /** Bumped by Sign in / Try again: the list is read again through the effect, so a later read cancels it. */
  const [again, setAgain] = useState(0);
  const [open, setOpen] = useState<string>();
  /** The row pressed last, to go back to. */
  const row = useRef<HTMLElement>(null);
  const [loading, setLoading] = useState(false);
  /** Show more's read in flight, by number: a new list read drops it, so it can't touch another folder's list. */
  const [moreLoading, setMoreLoading] = useState(false);
  const moreRead = useRef(0);

  useEffect(() => {
    let live = true;
    void keptGet<MailFolder[]>(worker.id, "folders").then((f) => f && setFolders((now) => (now.length ? now : f)));
    callDirect<MailFolder[]>(worker, "folders").then(
      (f) => {
        if (!live) return;
        setFolders(f);
        void keptPut(worker.id, "folders", f);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [worker]);

  const load = useCallback(
    (q: string) => {
      let live = true;
      setLoading(true);
      setProblem(undefined);
      moreRead.current++;
      setMoreLoading(false);
      // Why Gmail didn't answer then says nothing about now.
      void keptGet<Kept<MailList>>(worker.id, `list:${q}`).then((k) => live && k && setList((now) => (now?.query === q ? now : { ...k, stale: undefined, query: q })));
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
  const count = shown?.messages.length;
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
        <section aria-label="Messages" className={`relative min-w-0 overflow-y-auto border-r md:w-96 md:shrink-0 ${open ? "hidden md:block" : "flex-1 md:flex-none"}`}>
          <div className="flex gap-1 overflow-x-auto border-b px-gutter py-1.5 lg:hidden">
            {folders.map((f) => (
              <Button key={f.id} variant={f.query === query ? "secondary" : "ghost"} size="sm" onClick={() => (setQuery(f.query), setTyped(""), setOpen(undefined))}>
                {f.name}
              </Button>
            ))}
          </div>
          {(problem || shown?.stale) && <ErrorLine className="px-gutter py-2 text-meta [overflow-wrap:anywhere]">{shown ? `Last updated ${ago(shown.at)}. ` : ""}{problem?.text ?? shown?.stale}</ErrorLine>}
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
          {shown?.messages.map((m) => <Row key={m.id} m={m} open={m.id === open} onOpen={(pressed) => ((row.current = pressed), setOpen(m.id))} />)}
          <p role="status" className={count || (!shown && problem) ? "sr-only" : "py-6 text-center text-muted-foreground"}>
            {shown ? (count ? `${count}${after ? " or more" : ""} ${count === 1 ? "message" : "messages"}` : "Nothing here.") : !problem && "Loading…"}
          </p>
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
        {open ? <Reader worker={worker} id={open} onOpen={setOpen} onBack={() => (flushSync(() => setOpen(undefined)), row.current?.focus())} /> : <div className="hidden flex-1 items-center justify-center text-muted-foreground md:flex">Pick a message.</div>}
      </div>
    </div>
  );
}

// ---- Accounts: Gmail, through the publisher's Google OAuth client or your own

void openGoogleApp<Status>({
  client: gmail,
  words: { app: "Mail", service: "Gmail", api: "Gmail API", scope: "gmail.readonly", yours: "your mail" },
  description: "Mail has read-only access to Gmail.",
  account: (status) => status.accounts?.[0]?.account,
  kept: {
    get: (id) => keptGet<Status>(id, "status"),
    put: (id, status) => keptPut(id, "status", status),
    clear: (worker) => Promise.all([keptClear(), callDirect(worker, "forgetKept")]),
  },
  content: (worker, status, onSettings) => status.source === "none" ? null : <Mailbox worker={worker} status={status} onSettings={onSettings} />,
}).then((app) => createRoot(document.getElementById("root")!).render(app));
