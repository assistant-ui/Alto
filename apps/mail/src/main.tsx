// Mail's page: your mail, read-only. Folders and labels, a list, a search, and the message you open with its thread.
// Everything comes from this app's LiveWorker, called straight from this page, which reads your Gmail through its publisher's
// Google OAuth client or your own; this page never sees a token. Sign in with Google is the host's
// (liveWorker.oauth(gmail)). Nothing here sends, archives, labels
// or marks mail read. What was shown is kept on this device too, so it opens offline.
import "./styles.css";
import type { LiveWorker } from "@alto-os/sdk";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { AppName } from "alto-ui/app-name";
import { ErrorLine, Sidebar, SidebarItem, TextField } from "alto-ui/kit";
import { GoogleBar, openGoogleApp } from "../../shared/google/sign-in";
import { gmail } from "../../shared/google/clients";
import { callDirect, problemOf, type Problem } from "../../shared/direct";
import { ago } from "alto-ui/ago";
import { useMinute } from "alto-ui/use-minute";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import type { Kept, MailFolder, MailList, Status } from "../backend/src/index";
import { keptClear, keptGet, keptPut } from "./kept";
import { Reader, Row } from "./reader";

/** A list's first page, and each Show more's (at most the backend's 50: each message is a Gmail read). */
const PAGE = 25;
const MORE = 50;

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
  /** Why Show more failed, apart from why the list couldn't be read: the next press takes back only this. */
  const [moreProblem, setMoreProblem] = useState<Problem>();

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
      setMoreProblem(undefined);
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
    setMoreProblem(undefined);
    // The messages already shown are as old as they were: the next page says nothing newer about them.
    callDirect<Kept<MailList>>(worker, "list", q, { limit: MORE, after })
      .then((r) => mine === moreRead.current && setList((now) => (now?.query === q && now.after === after ? { ...r, query: q, at: Math.min(now.at, r.at), stale: now.stale ?? r.stale, messages: [...now.messages, ...r.messages] } : now)))
      .catch((e) => mine === moreRead.current && setMoreProblem(problemOf(e)))
      .finally(() => mine === moreRead.current && setMoreLoading(false));
  }

  function search(e: FormEvent) {
    e.preventDefault();
    setQuery(typed.trim());
    setOpen(undefined);
  }

  function selectFolder(folder: MailFolder) {
    setQuery(folder.query);
    setTyped("");
    setOpen(undefined);
  }

  const shown = list?.query === query ? list : undefined;
  const after = shown?.after;
  const count = shown?.messages.length;
  // Show more's is the later of the two.
  const why = moreProblem ?? problem;
  return (
    <>
      <GoogleBar action={{ label: "Account", run: onSettings }}>
        <form className="mail-search" onSubmit={search} role="search">
          <TextField icon={Search01Icon} label="Search mail" placeholder="Search mail" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </form>
      </GoogleBar>
      <main className="mail-columns">
        <Sidebar label="Folders and labels">
          {folders.map((f) => (
            <SidebarItem key={f.id} selected={f.query === query} onClick={() => selectFolder(f)}>
              {f.name}
            </SidebarItem>
          ))}
        </Sidebar>
        <section aria-label="Messages" className="mail-list">
          <div className="mail-folders">
            {folders.map((f) => (
              <button key={f.id} className="tb" aria-current={f.query === query} onClick={() => selectFolder(f)}>
                {f.name}
              </button>
            ))}
          </div>
          {(why || shown?.stale) && <ErrorLine>{shown ? `Last updated ${ago(shown.at)}. ` : ""}{why?.text ?? shown?.stale}</ErrorLine>}
          {why && (
            <button className={why.signIn ? "solid-btn" : "muted-btn"} disabled={loading} onClick={() => setAgain((n) => n + 1)}>
              {why.signIn ? "Sign in" : "Try again"}
            </button>
          )}
          {shown?.skipped?.map((s) => (
            <p key={s.account} className="mail-meta">
              {s.account}: {s.error}
            </p>
          ))}
          {!!count && (
            <div className="card">
              {shown.messages.map((m) => <Row key={m.id} m={m} open={m.id === open} onOpen={(pressed) => ((row.current = pressed), setOpen(m.id))} />)}
            </div>
          )}
          <p role="status" className={count || (!shown && why) ? "sr-only" : "mail-status"}>
            {shown ? (count ? `${count}${after ? " or more" : ""} ${count === 1 ? "message" : "messages"}` : "Nothing here.") : !why && "Loading…"}
          </p>
          {after && (
            <button className="tb" disabled={loading || moreLoading} onClick={() => showMore(query, after)}>
              Show more
            </button>
          )}
          <p className="mail-meta">{`${status.accounts?.[0]?.account ?? "Gmail"}, read-only.`}</p>
        </section>
        {open ? <Reader worker={worker} id={open} onOpen={setOpen} onBack={() => (flushSync(() => setOpen(undefined)), row.current?.focus())} /> : <div className="alone">Pick a message.</div>}
      </main>
    </>
  );
}

// ---- Accounts: Gmail, through the publisher's Google OAuth client or your own

void openGoogleApp<Status>({
  client: gmail,
  words: { app: "Mail", service: "Gmail", api: "Gmail API", scope: "gmail.readonly", yours: "your mail" },
  description: <><AppName /> has read-only access to Gmail.</>,
  account: (status) => status.accounts?.[0]?.account,
  kept: {
    get: (id) => keptGet<Status>(id, "status"),
    put: (id, status) => keptPut(id, "status", status),
    clear: (worker) => Promise.all([keptClear(), callDirect(worker, "forgetKept")]),
  },
  content: (worker, status, onSettings) => status.source === "none" ? null : <Mailbox worker={worker} status={status} onSettings={onSettings} />,
}).then((app) => createRoot(document.getElementById("root")!).render(app));
