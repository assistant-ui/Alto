// One stream as the page shows it, a channel in the middle or a thread beside it: its messages in a column that scrolls
// under the bar, oldest at the top, and the composer at its foot. The newest messages are the stream's document (the
// host's Stream, which view follows); older ones come from history as the person scrolls up, and stay until a break, such
// as a reconnect (history.ts). What the person sends shows at once and is marked "Not sent. Retry" if it fails; its words are never lost.
import { ArrowTurnBackwardIcon, ArrowUp02Icon, Attachment01Icon, BubbleChatIcon, Cancel01Icon, Copy01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, PinIcon, PinOffIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { commitFirst, composing, escapes } from "alto-ui/keys";
import { Avatar, Fold, IconButton, Item, LearnMore, Menu, ShimmerText, TextReveal } from "alto-ui/kit";
import { ago } from "alto-ui/ago";
import { copyText } from "alto-ui/clipboard";
import { Markdown } from "alto-ui/markdown";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { LIMITS, quoted, type Agent, type Member, type Message, type State, type Thread } from "../backend/src/community";
import { AgentFace, answering } from "./agents";
import { MessageFiles, UploadTray, type Upload } from "./files";
import { replies } from "./forum";
import { useStream, type Documents } from "./history";
import type { Send } from "./main";
import { markMentions, useMentionPicker, type Mentionable } from "./mentions";
import { EVERYONE } from "../backend/src/mentions";
import { ReactButton, Reactions, useReactions } from "./reactions";

/** Whether the welcome's words came in already on this page: they do once. */
let revealed = false;

/** What a stream is to the view: its id, what it is called, and what its empty composer says. `slow`: its channel's slow mode, by the channel. */
export type Place = { id: string; label: string; hint: string; slow: { channel: string; seconds: number } };

/** A message on its way: shown at once, under its stream's newest, until the file has it. */
export type Pending = { id: string; channel: string; thread?: string; text: string; replyTo?: string; files?: Upload[]; at: number; failed?: boolean; /** The file has it. */ sent?: boolean };

/** Messages by one author within this long of the one before show under one name. */
const RUN_MS = 5 * 60_000;

/** "3:41 PM" today, "Yesterday 3:41 PM", or "Dec 3, 3:41 PM". */
export function when(at: number): string {
  const time = new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const day = new Date(at).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  if (day === today) return time;
  if (day === today - 86_400_000) return `Yesterday ${time}`;
  return `${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${time}`;
}

/**
 * A link in a message opens in a new tab by itself, but for three. One with no whole address leads nowhere: the tab would
 * be this app's page, outside Alto. One to Alto itself, and one with a name or password in it
 * (https://alto-os.com@evil.example), which reads like another site's: anyone may write here, so both go through Alto,
 * which refuses them and says so.
 */
function stopBadLinks(e: MouseEvent) {
  const href = (e.target as Element).closest("a")?.getAttribute("href");
  if (href == null || e.button === 2) return;
  const url = URL.parse(href);
  // Alto's origin, as its script in the page checked it (workers/sandbox/src/inject.ts).
  const own = (window as { "alto:parent"?: string })["alto:parent"];
  if (url && !url.username && !url.password && url.origin !== own) return;
  e.preventDefault();
  if (url) void alto.openExternal(url.href).catch(() => {});
}

/** What a system line says happened. */
const HAPPENED: Record<string, string> = { joined: "joined", left: "left", removed: "was removed", imported: "brought this community in from a copy" };

export function StreamView({ place, start, documents, send, touched, read, me, members, agents, working, canWrite, canPost, cannotPost, isAdmin, pinned, goTo, firstRun, pending, threads, unreadThread, worker, problem, returned, mentionable, uploads, dropping, onAttach, onRetryUpload, onRemoveUpload, onSend, onRetry, onEdit, onDelete, onReact, onPin, onThread, onSeen, onArrived, onInvite }: {
  place: Place;
  /** What the top of its history says. */
  start?: ReactNode;
  /** Where its messages come from (history.ts). */
  documents?: Documents;
  send: Send;
  touched: State["touched"];
  /** The person's read marker as the stream opened (the view is the stream's own, made anew for each). */
  read: number;
  me?: string;
  members: Member[];
  agents: Agent[];
  /** The person's own agents that are at work now, wherever. */
  working: Agent[];
  /** Whether the person is more than a guest: they react. */
  canWrite: boolean;
  /** Whether the person may write here; if not, why (shown where the composer would be), or nothing for a guest. */
  canPost: boolean;
  cannotPost?: string;
  isAdmin: boolean;
  pinned: Set<string>;
  /** A message to show, picked elsewhere (the pinned list); a new object shows it again. */
  goTo?: { id: string };
  /** The community is new and the person is its owner: Invite people beside the welcome. */
  firstRun: boolean;
  pending: Pending[];
  /** A channel's threads, by the message each started from; none in a thread. */
  threads?: Map<string, Thread>;
  unreadThread?: (t: Thread) => boolean;
  worker: LiveWorker;
  problem: (e: unknown) => void;
  /** Changes when a message is put back in the composer (putBack). */
  returned: number;
  /** Who the person can mention. */
  mentionable: Mentionable[];
  /** The files the next message here takes. */
  uploads: Upload[];
  /** Files are being dragged over the page, and would go on the next message here. */
  dropping: boolean;
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string, replyTo?: string) => void;
  onRetry: (p: Pending) => void;
  onEdit: (m: Message, text: string) => Promise<boolean>;
  onDelete: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => Promise<unknown>;
  onPin?: (m: Message, on: boolean) => void;
  /** Opens the thread from this message, or starts it. */
  onThread?: (m: Message) => void;
  onSeen: (m: Message) => void;
  /** The file has these waiting messages now. */
  onArrived: (ids: string[]) => void;
  onInvite: () => void;
}) {
  const { stream, older, readOlder, broke } = useStream(place.id, documents, send, touched, problem);
  const [replying, setReplying] = useState<Message>();
  const [editing, setEditing] = useState<string>();
  const [flash, setFlash] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** Where the person had read to as the stream opened, or the newest message shown before the last break: the "New" line stays above the first message after it. */
  const [readFrom, setReadFrom] = useState(read);
  const byId = new Map(members.map((m) => [m.id, m]));
  const nameOf = (id: string) => byId.get(id)?.name ?? agents.find((a) => a.id === id)?.name ?? (id === me ? "You" : "Someone");

  // The document's messages, after the older ones history brought that it no longer holds.
  const doc = stream?.messages ?? [];
  const from = doc[0]?.n ?? Number.MAX_SAFE_INTEGER;
  const more = older ? older.more : (stream?.more ?? false);
  // A thread's first is the message it started from.
  const messages = [...(!more && stream?.root ? [stream.root] : []), ...(older?.messages ?? []).filter((m) => m.n < from), ...doc];
  const shown = new Set(messages.map((m) => m.id));
  const waiting = pending.filter((p) => !shown.has(p.id));
  const newest = messages.at(-1);
  useEffect(() => {
    if (waiting.length < pending.length) onArrived(pending.filter((p) => shown.has(p.id)).map((p) => p.id));
  }, [stream]);

  // The newest message in view as it comes, while the person is at the foot; the channel opens at its foot.
  useLayoutEffect(() => {
    const box = scroller.current;
    if (box && atBottom.current) box.scrollTop = box.scrollHeight;
  }, [newest?.id, waiting.length, !!stream]);
  // Read up to the newest while the page is in view.
  useEffect(() => {
    if (!newest || newest.n <= 0) return;
    const look = () => document.visibilityState === "visible" && onSeen(newest);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [newest?.id]);

  // Older messages as the top comes into view, the scroll kept where it was.
  const top = useRef<HTMLDivElement>(null);
  const loading = useRef(false);
  useEffect(() => {
    const el = top.current;
    if (!el || !more) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || loading.current || !messages[0]) return;
      const box = scroller.current!;
      const fromBottom = box.scrollHeight - box.scrollTop;
      loading.current = true;
      void readOlder().finally(() => {
        loading.current = false;
        requestAnimationFrame(() => (box.scrollTop = box.scrollHeight - fromBottom));
      });
    }, { root: scroller.current });
    seen.observe(el);
    return () => seen.disconnect();
  }, [more, messages[0]?.id]);

  /** The message `find` picks from the list's rows, reading older ones until it is here; nothing if there is none, or they can't be read. */
  async function reach(find: (rows: HTMLElement[]) => HTMLElement | undefined): Promise<HTMLElement | undefined> {
    for (;;) {
      // Looked at again after each read: the person may have gone to another channel, or closed the thread.
      if (!scroller.current) return undefined;
      const rows = [...scroller.current.querySelectorAll<HTMLElement>("[data-id]")];
      const row = find(rows);
      if (row || !(await readOlder())) return row;
    }
  }
  // After a break (a reconnect), what came meanwhile is under the "New" line, and someone who had scrolled up is taken
  // back to the message they were at, or to the newest if it can't be read.
  const spot = useRef<{ n: number; top: number }>(undefined);
  // Before the list, shorter now, scrolls by itself.
  useLayoutEffect(() => {
    if (!broke) return;
    setReadFrom(broke.after);
    if (atBottom.current || !spot.current) return;
    const { n, top } = spot.current;
    const box = scroller.current!;
    loading.current = true;
    // The last one at or before it: that one, or the one before it if it was deleted.
    void reach((rows) => rows.filter((row) => Number(row.dataset.n) <= n).at(-1)).then((el) => {
      loading.current = false;
      if (el) box.scrollTop += el.getBoundingClientRect().top - top;
      else box.scrollTop = box.scrollHeight;
    });
  }, [broke]);

  /** Shows a message (one a reply answers, or a pinned one), reading older history until it is here. */
  async function jump(id: string) {
    atBottom.current = false;
    const el = await reach((rows) => rows.find((row) => row.dataset.id === id));
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? undefined : f)), 1600);
  }

  useEffect(() => {
    if (goTo && stream) void jump(goTo.id);
  }, [goTo, !!stream]);

  const newAt = messages.find((m) => m.n > readFrom && m.author !== me && m.authorKind !== "system")?.id;

  const busy = new Intl.ListFormat("en").format(answering(working, place.slow.channel, messages).map((a) => a.name));
  // Kept while the line folds away.
  const said = useRef("");
  if (busy) said.current = `${busy} ${busy.includes(" and ") ? "are" : "is"} answering…`;
  /** The live agent a reply is to, by its name: it hears a reply that mentions it. */
  const replyAgent = replying?.authorKind === "agent" ? agents.find((a) => a.id === replying.author && a.endedAt === undefined)?.name : undefined;

  let previous: Message | undefined;
  return (
    <div className="stream" data-stream={place.id}>
      <div
        ref={scroller}
        className="stream-scroll"
        onScroll={(e) => {
          const box = e.currentTarget;
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
          if (loading.current) return;
          const { left, top, width, height } = box.getBoundingClientRect();
          const at = document.elementFromPoint(left + width / 2, top + height / 2)?.closest<HTMLElement>("[data-id]");
          if (at) spot.current = { n: Number(at.dataset.n), top: at.getBoundingClientRect().top };
        }}
        onClick={stopBadLinks}
        onAuxClick={stopBadLinks}
      >
        <div className="stream-column">
          {more && <div ref={top} className="stream-more" aria-hidden />}
          {!more && stream && start}
          {stream && !messages.length && !waiting.length && <p className="quiet stream-empty">No messages yet. Say hello.</p>}
          <ol className="messages" aria-label={`Messages in ${place.label}`}>
            {messages.map((m) => {
              const run = previous && !m.replyTo && m.authorKind !== "system" && previous.authorKind === m.authorKind && previous.author === m.author && m.at - previous.at < RUN_MS && newAt !== m.id;
              previous = m;
              const author = byId.get(m.author);
              const thread = threads?.get(m.id);
              return (
                <Fragment key={m.id}>
                  {newAt === m.id && (
                    <li className="new-line" aria-label="New messages">
                      <span>New</span>
                    </li>
                  )}
                  {m.authorKind === "system" ? (
                    <li data-n={m.n} data-id={m.id} className="system-line">
                      <span>{`${nameOf(m.author)} ${HAPPENED[m.text] ?? m.text}.`}</span>
                      <time>{when(m.at)}</time>
                    </li>
                  ) : (
                    <MessageRow
                      m={m}
                      run={!!run}
                      name={nameOf(m.author)}
                      image={author?.image}
                      me={me}
                      canWrite={canWrite}
                      canReply={canPost && m.id !== stream?.root?.id}
                      isAdmin={isAdmin}
                      nameOf={nameOf}
                      thread={thread}
                      threadUnread={!!thread && !!unreadThread?.(thread)}
                      onThread={onThread && (thread || canPost) ? () => onThread(m) : undefined}
                      pinned={pinned.has(m.id)}
                      flash={flash === m.id}
                      editing={editing === m.id}
                      reveal={firstRun && m.id === "welcome" && !revealed && (revealed = true)}
                      quoteName={m.reply ? nameOf(m.reply.author) : ""}
                      onReply={() => setReplying(m)}
                      onEdit={() => setEditing(m.id)}
                      onEdited={async (text) => {
                        if (await onEdit(m, text)) setEditing(undefined);
                      }}
                      onCancelEdit={() => setEditing(undefined)}
                      onDelete={() => onDelete(m)}
                      onReact={(emoji, on) => onReact(m, emoji, on)}
                      onPin={onPin && ((on) => onPin(m, on))}
                      onJump={(id) => void jump(id)}
                      files={m.files && <MessageFiles files={m.files} worker={worker} problem={problem} />}
                    >
                      {firstRun && m.id === "welcome" && (
                        <button type="button" className="solid-btn invite" onClick={onInvite}>
                          Invite people
                        </button>
                      )}
                    </MessageRow>
                  )}
                </Fragment>
              );
            })}
            {waiting.map((p) => (
              <li key={p.id} className={`message${p.failed ? " is-failed" : " is-sending"}`}>
                <div className="message-side">
                  <Avatar name={nameOf(me ?? "")} image={me ? byId.get(me)?.image : undefined} size={32} />
                </div>
                <div className="message-main">
                  <div className="message-head">
                    <b>{nameOf(me ?? "")}</b>
                  </div>
                  <div className="message-text">
                    <Markdown text={p.text} />
                  </div>
                  {p.files && <MessageFiles files={p.files} worker={worker} problem={problem} />}
                  {p.failed && (
                    <button type="button" className="retry" onClick={() => onRetry(p)}>
                      Not sent. Retry
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ol>
          <Fold open={!!busy}>
            <p className="answering" role="status">
              <ShimmerText>{said.current}</ShimmerText>
            </p>
          </Fold>
        </div>
      </div>
      {canPost ? (
        <Composer key={place.id} place={place} returned={returned} mentionable={mentionable} replying={replying} replyName={replying ? nameOf(replying.author) : ""} replyAgent={replyAgent} onCancelReply={() => setReplying(undefined)} uploads={uploads} dropping={dropping} onAttach={onAttach} onRetryUpload={onRetryUpload} onRemoveUpload={onRemoveUpload} onSend={(text) => {
          atBottom.current = true;
          onSend(text, replying?.id);
          setReplying(undefined);
        }} />
      ) : (
        cannotPost && <p className="composer-note">{cannotPost}</p>
      )}
    </div>
  );
}

function MessageRow({ m, run, name, image, me, canWrite, canReply, isAdmin, nameOf, thread, threadUnread, onThread, pinned, flash, editing, reveal, quoteName, onReply, onEdit, onEdited, onCancelEdit, onDelete, onReact, onPin, onJump, files, children }: {
  m: Message;
  run: boolean;
  name: string;
  image?: string;
  me?: string;
  canWrite: boolean;
  canReply: boolean;
  isAdmin: boolean;
  nameOf: (id: string) => string;
  /** The thread that started from it. */
  thread?: Thread;
  threadUnread: boolean;
  onThread?: () => void;
  pinned: boolean;
  flash: boolean;
  editing: boolean;
  /** Its words come in once (the welcome, the first time its owner sees it). */
  reveal: boolean;
  quoteName: string;
  onReply: () => void;
  onEdit: () => void;
  onEdited: (text: string) => Promise<void>;
  onCancelEdit: () => void;
  onDelete: () => void;
  onReact: (emoji: string, on: boolean) => Promise<unknown>;
  onPin?: (on: boolean) => void;
  onJump: (id: string) => void;
  /** Its files, under its words. */
  files?: ReactNode;
  children?: ReactNode;
}) {
  const mine = m.author === me;
  const { shown, toggle } = useReactions(m.reactions, me, onReact);
  // Kept from the row's first render: the page lets the welcome come in only once.
  const [revealing] = useState(reveal);
  const body = m.deleted ? <p className="message-gone">Message deleted</p> : <Markdown text={m.text} rehype={m.mentions && [markMentions(m.mentions)]} />;
  const mentionsMe = !mine && m.mentions?.some((x) => x.id === me || x.id === EVERYONE);
  return (
    <li data-n={m.n} data-id={m.id} className={`message${run ? " is-run" : ""}${mentionsMe ? " is-mention" : ""}${flash ? " is-flash" : ""}`} tabIndex={-1}>
      {m.reply && (
        <button type="button" className="quote" onClick={() => onJump(m.reply!.id)}>
          <QuoteBend />
          <b>{quoteName}</b>
          <span>{quoted(m.reply)}</span>
        </button>
      )}
      <div className="message-side">{run ? <time className="message-time-short">{new Date(m.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time> : m.authorKind === "agent" ? <AgentFace name={name} size={32} /> : <Avatar name={name} image={image} size={32} />}</div>
      <div className="message-main">
        {!run && (
          <div className="message-head">
            <b>{name}</b>
            {m.authorKind === "agent" && <span className="tag">Agent</span>}
            <time>{when(m.at)}</time>
            {pinned && <small>Pinned</small>}
          </div>
        )}
        {editing ? (
          <EditField text={m.text} blank={!!m.files} onSave={onEdited} onCancel={onCancelEdit} />
        ) : (
          <div className="message-text">
            {revealing ? <TextReveal>{body}</TextReveal> : body}
            {m.editedAt && !m.deleted && <small className="edited">(edited)</small>}
          </div>
        )}
        {files}
        <Reactions shown={shown} me={me} nameOf={nameOf} onToggle={canWrite ? toggle : undefined} />
        {thread && (
          <LearnMore className="thread-link" data-unread={threadUnread || undefined} onClick={onThread}>
            {thread.last && thread.count ? `${replies(thread.count)}, last ${ago(thread.last.at)}` : thread.title}
          </LearnMore>
        )}
        {children}
      </div>
      {!m.deleted && !editing && (
        <div className="message-tools pill">
          {canWrite && <ReactButton onPick={(emoji) => toggle(emoji, true)} />}
          {canReply && <IconButton icon={ArrowTurnBackwardIcon} label="Reply" onClick={onReply} />}
          {onThread && <IconButton icon={BubbleChatIcon} label={thread ? "Open thread" : "Start a thread"} onClick={onThread} />}
          <Menu label="Message" align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
            {mine && (
              <Item icon={PencilEdit02Icon} onSelect={onEdit}>
                Edit
              </Item>
            )}
            {m.text && (
              <Item icon={Copy01Icon} onSelect={() => void copyText(m.text)}>
                Copy text
              </Item>
            )}
            {isAdmin && onPin && (
              <Item icon={pinned ? PinOffIcon : PinIcon} onSelect={() => onPin(!pinned)}>
                {pinned ? "Unpin" : "Pin"}
              </Item>
            )}
            {(mine || isAdmin) && (
              <Item icon={Delete02Icon} danger onSelect={onDelete}>
                Delete
              </Item>
            )}
          </Menu>
        </div>
      )}
    </li>
  );
}

/** The bend over a reply's quote, as Discord draws it. */
const QuoteBend = () => <span className="quote-bend" aria-hidden />;

/** A message's words being changed: Enter saves, Escape leaves them. `blank`: they may all go, as its files stay. */
function EditField({ text, blank, onSave, onCancel }: { text: string; blank: boolean; onSave: (text: string) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(text);
  const ready = blank || !!draft.trim();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current!;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (escapes(e)) (e.preventDefault(), onCancel());
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) (e.preventDefault(), ready && void onSave(draft));
  };
  return (
    <div className="edit">
      <label className="field">
        <textarea ref={box} aria-label="Message" rows={2} maxLength={LIMITS.chars} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={onKey} />
      </label>
      <p className="quiet">
        Escape to <button type="button" className="link" onClick={onCancel}>cancel</button>, Enter to <button type="button" className="link" disabled={!ready} onClick={() => void onSave(draft)}>save</button>
      </p>
    </div>
  );
}

/** What the person writes in a stream, as this page has it. */
const drafts = new Map<string, string>();
// This browser keeps them too, so a restart of the page loses none: by the community's file and the person, whom the page
// knows a moment after it opens (draftsOf). Nobody else's are ever shown, and they go once someone else opens a community
// on the same host, or one opens signed out (dropDrafts).
const DRAFTS = "community:draft:";
/** Where this page's are kept: "<file>:<person>:". Unset until the person is known. */
let mine: string | undefined;
const keptKeys = () => Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter((k) => k.startsWith(DRAFTS));
const draftOf = (stream: string) => drafts.get(stream) ?? "";
function setDraft(stream: string, text: string) {
  drafts.set(stream, text);
  if (mine === undefined) return;
  try {
    if (text) localStorage.setItem(DRAFTS + mine + stream, text);
    else localStorage.removeItem(DRAFTS + mine + stream);
  } catch {
    // Storage full or blocked: keepDrafts says so.
  }
}
/** Two drafts of one stream as one: neither twice. */
const both = (one: string, two: string) => (one.includes(two) ? one : two.includes(one) ? two : `${one}\n${two}`);

/**
 * The page is `person`'s, in the community `file`: the drafts this browser kept for them are here again, before what they
 * wrote since it opened, and anyone else's on this file's host go. The composers read theirs again after it.
 */
export function draftsOf(file: string, person: string) {
  const next = `${file}:${person}:`;
  if (mine === next) return;
  // Someone else signed in while the page stayed: what it has was theirs.
  if (mine !== undefined) drafts.clear();
  mine = next;
  try {
    // "<host>-<class>-<key>": a person's id is the host's, so another host's drafts are left alone.
    const host = `${DRAFTS}${file.replace(/-[A-Z].*$/, "")}-`;
    for (const key of keptKeys()) {
      if (key.startsWith(DRAFTS + mine)) {
        const stream = key.slice((DRAFTS + mine).length);
        setDraft(stream, both(localStorage.getItem(key)!, draftOf(stream)));
      } else if ((key.startsWith(host) || key.startsWith(`${DRAFTS}${file}:`)) && !key.includes(`:${person}:`)) localStorage.removeItem(key);
    }
  } catch {
    // Storage blocked: the page's own drafts are all there are.
  }
  for (const [stream, text] of drafts) setDraft(stream, text);
}
/** Nobody is signed in: every draft kept here goes. */
export function dropDrafts() {
  try {
    for (const key of keptKeys()) localStorage.removeItem(key);
  } catch {
    // Storage blocked: none were kept.
  }
}
/** Before the page restarts: whether this browser has every draft of this page. Another window's in the same stream is kept too. */
export function keepDrafts(): boolean {
  const written = [...drafts].filter(([, text]) => text.trim());
  if (!written.length) return true;
  if (mine === undefined) return false;
  try {
    for (const [stream, text] of written) localStorage.setItem(DRAFTS + mine + stream, both(localStorage.getItem(DRAFTS + mine + stream) ?? "", text));
    return true;
  } catch {
    return false;
  }
}
/** When the person last wrote from this page in each channel in slow mode, for its wait. The file keeps its own. */
const sentAt = new Map<string, number>();

/** Seconds left of a channel's slow mode, counting down. */
function useSlow(channel: string, slow: number): number {
  const [, tick] = useState(0);
  const left = slow ? Math.max(0, Math.ceil(((sentAt.get(channel) ?? 0) + slow * 1000 - Date.now()) / 1000)) : 0;
  useEffect(() => {
    if (!left) return;
    const soon = setTimeout(() => tick((n) => n + 1), 1000);
    return () => clearTimeout(soon);
  });
  return left;
}

/** Puts a message's words back in its stream's composer, before what was typed since. It never went, so slow mode doesn't count it. */
export function putBack(p: Pending) {
  const stream = p.thread ?? p.channel;
  setDraft(stream, [p.text, draftOf(stream)].filter(Boolean).join("\n"));
  sentAt.delete(p.channel);
}

function Composer({ place, returned, mentionable, replying, replyName, replyAgent, onCancelReply, uploads, dropping, onAttach, onRetryUpload, onRemoveUpload, onSend }: {
  place: Place;
  returned: number;
  mentionable: Mentionable[];
  replying?: Message;
  replyName: string;
  /** The name of the agent it answers, which hears of it only if it is mentioned: so the reply starts with that. */
  replyAgent?: string;
  onCancelReply: () => void;
  uploads: Upload[];
  /** Files are being dragged over the page. */
  dropping: boolean;
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string) => void;
}) {
  const { channel, seconds: slow } = place.slow;
  const [text, setText] = useState(() => draftOf(place.id));
  const wait = useSlow(channel, slow);
  const hint = wait ? `Slow mode: you can write again in ${wait} s` : slow ? `${place.hint} (slow mode: one every ${slow < 60 ? `${slow} s` : `${slow / 60} min`})` : place.hint;
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const mention = useMentionPicker(box, text, setText, mentionable);
  // A message waits for its files: one still uploading, or that didn't, is sent or taken off first.
  const uploading = uploads.some((u) => !u.done);
  // Words put back before a draft may be too many: they stay here to be cut.
  const long = [...text].length > LIMITS.chars;
  const ready = !uploading && !long && !wait && (!!text.trim() || uploads.length > 0);
  useEffect(() => setDraft(place.id, text), [place.id, text]);
  // A message put back is in the draft by now.
  useEffect(() => setText(draftOf(place.id)), [returned]);
  useEffect(() => {
    if (!replying) return;
    box.current?.focus();
    if (!replyAgent) return;
    const tag = `@${replyAgent}`;
    setText((t) => (t.includes(tag) ? t : `${tag} ${t}`));
    // Not replying after all, with nothing written yet.
    return () => setText((t) => (t.trim() === tag ? "" : t));
  }, [replying?.id]);
  function send() {
    if (!ready) return;
    if (slow) sentAt.set(channel, Date.now());
    onSend(text);
    setText("");
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (mention.onKey(e)) return;
    if (escapes(e) && replying) (e.preventDefault(), onCancelReply());
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) (e.preventDefault(), send());
  };
  /** A pasted screenshot or file. A copy from a document or a sheet brings its words and a picture of them: the words go in. */
  const onPaste = (e: ClipboardEvent) => {
    const { files, types } = e.clipboardData;
    if (!files.length || (types.includes("text/html") && types.includes("text/plain"))) return;
    e.preventDefault();
    onAttach([...files]);
  };
  return (
    <form className="composer" aria-label="Write" onSubmit={(e) => (e.preventDefault(), send())}>
      {mention.list}
      {replying && (
        <div className="composer-reply">
          <span>
            Replying to <b>{replyName}</b>
          </span>
          <IconButton icon={Cancel01Icon} label="Don't reply" size={16} onClick={onCancelReply} />
        </div>
      )}
      {uploads.length > 0 && <UploadTray uploads={uploads} onRetry={onRetryUpload} onRemove={onRemoveUpload} />}
      <div className="field composer-field" data-dropping={dropping || undefined}>
        <IconButton icon={Attachment01Icon} label="Attach files" side="top" className="attach" onClick={() => picker.current?.click()} />
        <input ref={picker} type="file" multiple hidden onChange={(e) => {
          onAttach([...(e.target.files ?? [])]);
          // The same file may be picked again.
          e.target.value = "";
        }} />
        <textarea ref={box} aria-label="Message" rows={1} placeholder={dropping ? "Drop to attach" : hint} maxLength={LIMITS.chars} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} {...mention.props} />
        <IconButton type="submit" icon={ArrowUp02Icon} label={uploading ? "Send, once the files are uploaded" : long ? `Over ${LIMITS.chars.toLocaleString("en")} characters` : wait ? `Send in ${wait} s` : "Send"} className="send" disabled={!ready} />
      </div>
    </form>
  );
}
