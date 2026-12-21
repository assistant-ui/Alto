// One channel as the page shows it: its messages in a column that scrolls under the bar, oldest at the top, and the
// composer at its foot. The newest messages are the channel's document (the host's Stream, which view follows);
// older ones come from history as the person scrolls up, and stay here while the page is open. What the person sends
// shows at once and is marked "Not sent. Retry" if it fails; its words are never lost.
import { ArrowTurnBackwardIcon, ArrowUp02Icon, Attachment01Icon, Cancel01Icon, Copy01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, PinIcon, PinOffIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { Avatar, IconButton, Item, Menu, TextReveal } from "alto-ui/kit";
import { copyText } from "alto-ui/clipboard";
import { Markdown } from "alto-ui/markdown";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { LIMITS, type Channel, type Member, type Message, type Stream } from "../backend/src/community";
import { MessageFiles, UploadTray, type Upload } from "./files";
import { ReactButton, Reactions, useReactions } from "./reactions";

/** Whether the welcome's words came in already on this page: they do once. */
let revealed = false;

/** A message on its way: shown at once, under the channel's newest, until the file has it. */
export type Pending = { id: string; channel: string; text: string; replyTo?: string; files?: Upload[]; at: number; failed?: boolean };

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

/** A link in a message opens outside the app, through Alto (a frame can't open one itself). */
function openLinks(e: MouseEvent) {
  const a = (e.target as Element).closest("a[href]");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href")!;
  if (/^https:\/\//i.test(href)) void alto.openExternal(href).catch(() => {});
}

/** What a system line says happened. */
const HAPPENED: Record<string, string> = { joined: "joined", left: "left", removed: "was removed" };

export function StreamView({ channel, stream, older, read, me, members, canWrite, canPost, cannotPost, isAdmin, pinned, goTo, firstRun, pending, worker, problem, returned, uploads, onAttach, onRetryUpload, onRemoveUpload, onSend, onRetry, onEdit, onDelete, onReact, onPin, onSeen, onOlder, onInvite }: {
  channel: Channel;
  stream?: Stream;
  /** Older messages history read, oldest first, and whether it has more. */
  older?: Stream;
  /** The person's read marker as the channel opened (the view is the channel's own, made anew for each). */
  read: number;
  me?: string;
  members: Member[];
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
  worker: LiveWorker;
  problem: (e: unknown) => void;
  /** Changes when a message is put back in the composer (putBack). */
  returned: number;
  /** The files the next message here takes. */
  uploads: Upload[];
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string, replyTo?: string) => void;
  onRetry: (p: Pending) => void;
  onEdit: (m: Message, text: string) => Promise<boolean>;
  onDelete: (m: Message) => void;
  onReact: (m: Message, emoji: string, on: boolean) => Promise<unknown>;
  onPin: (m: Message, on: boolean) => void;
  onSeen: (m: Message) => void;
  /** Reads the messages before the one with id `before`; answers whether any came. */
  onOlder: (before: string) => Promise<boolean>;
  onInvite: () => void;
}) {
  const [replying, setReplying] = useState<Message>();
  const [editing, setEditing] = useState<string>();
  const [flash, setFlash] = useState<string>();
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  /** Where the person had read to as the channel opened: the "New" line stays above the first message after it. */
  const [readFrom] = useState(read);
  const byId = new Map(members.map((m) => [m.id, m]));
  const nameOf = (id: string) => byId.get(id)?.name ?? (id === me ? "You" : "Someone");

  // The document's messages, after the older ones history brought that it no longer holds.
  const doc = stream?.messages ?? [];
  const from = doc[0]?.n ?? Number.MAX_SAFE_INTEGER;
  const messages = [...(older?.messages ?? []).filter((m) => m.n < from), ...doc];
  const shown = new Set(messages.map((m) => m.id));
  const waiting = pending.filter((p) => !shown.has(p.id));
  const more = older ? older.more : (stream?.more ?? false);
  const newest = messages.at(-1);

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
      void onOlder(messages[0].id).finally(() => {
        loading.current = false;
        requestAnimationFrame(() => (box.scrollTop = box.scrollHeight - fromBottom));
      });
    }, { root: scroller.current });
    seen.observe(el);
    return () => seen.disconnect();
  }, [more, messages[0]?.id]);

  /** Shows a message (one a reply answers, or a pinned one), reading older history until it is here. */
  async function jump(id: string) {
    atBottom.current = false;
    while (!document.getElementById(`m-${id}`)) {
      const oldest = scroller.current?.querySelector<HTMLElement>("[data-id]")?.dataset.id;
      if (!oldest || !(await onOlder(oldest))) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    const el = document.getElementById(`m-${id}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    setFlash(id);
    setTimeout(() => setFlash((f) => (f === id ? undefined : f)), 1600);
  }

  useEffect(() => {
    if (goTo && stream) void jump(goTo.id);
  }, [goTo, !!stream]);

  // Files dragged over the page: they go on the next message, wherever they are let go (left to the browser, it would
  // open the file in the app's place, and what is typed here with it).
  const [dropping, setDropping] = useState(false);
  const attach = useRef<((files: File[]) => void) | undefined>(undefined);
  attach.current = canPost ? onAttach : undefined;
  useEffect(() => {
    const over = (e: DragEvent) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (!attach.current) e.dataTransfer.dropEffect = "none";
      else setDropping(true);
    };
    const drop = (e: DragEvent) => {
      setDropping(false);
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      if (e.dataTransfer.files.length) attach.current?.([...e.dataTransfer.files]);
    };
    const leave = (e: DragEvent) => !e.relatedTarget && setDropping(false);
    addEventListener("dragover", over);
    addEventListener("drop", drop);
    addEventListener("dragleave", leave);
    return () => {
      removeEventListener("dragover", over);
      removeEventListener("drop", drop);
      removeEventListener("dragleave", leave);
    };
  }, []);

  const newAt = messages.find((m) => m.n > readFrom && m.author !== me && m.authorKind !== "system")?.id;

  let previous: Message | undefined;
  return (
    <div className="stream">
      <div
        ref={scroller}
        className="stream-scroll"
        onScroll={(e) => {
          const box = e.currentTarget;
          atBottom.current = box.scrollHeight - box.scrollTop - box.clientHeight < 48;
        }}
        onClick={openLinks}
      >
        <div className="stream-column">
          {more && <div ref={top} className="stream-more" aria-hidden />}
          {!more && stream && <ChannelStart channel={channel} />}
          {stream && !messages.length && !waiting.length && <p className="quiet stream-empty">No messages yet. Say hello.</p>}
          <ol className="messages" aria-label={`Messages in #${channel.name}`}>
            {messages.map((m) => {
              const run = previous && !m.replyTo && m.authorKind === "person" && previous.authorKind === m.authorKind && previous.author === m.author && m.at - previous.at < RUN_MS && newAt !== m.id;
              previous = m;
              const author = byId.get(m.author);
              return (
                <Fragment key={m.id}>
                  {newAt === m.id && (
                    <li className="new-line" aria-label="New messages">
                      <span>New</span>
                    </li>
                  )}
                  {m.authorKind === "system" ? (
                    <li id={`m-${m.id}`} data-n={m.n} data-id={m.id} className="system-line">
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
                      canPost={canPost}
                      isAdmin={isAdmin}
                      nameOf={nameOf}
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
                      onPin={(on) => onPin(m, on)}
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
        </div>
      </div>
      {canPost ? (
        <Composer key={channel.id} channel={channel} slow={isAdmin ? 0 : channel.slow} returned={returned} replying={replying} replyName={replying ? nameOf(replying.author) : ""} onCancelReply={() => setReplying(undefined)} uploads={uploads} dropping={dropping} onAttach={onAttach} onRetryUpload={onRetryUpload} onRemoveUpload={onRemoveUpload} onSend={(text) => {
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

/** The top of a channel's history: what it is. */
const ChannelStart = ({ channel }: { channel: Channel }) => (
  <div className="channel-start">
    <h2>{`Welcome to #${channel.name}`}</h2>
    <p>{channel.topic || `This is the start of #${channel.name}.`}</p>
  </div>
);

function MessageRow({ m, run, name, image, me, canWrite, canPost, isAdmin, nameOf, pinned, flash, editing, reveal, quoteName, onReply, onEdit, onEdited, onCancelEdit, onDelete, onReact, onPin, onJump, files, children }: {
  m: Message;
  run: boolean;
  name: string;
  image?: string;
  me?: string;
  canWrite: boolean;
  canPost: boolean;
  isAdmin: boolean;
  nameOf: (id: string) => string;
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
  onPin: (on: boolean) => void;
  onJump: (id: string) => void;
  /** Its files, under its words. */
  files?: ReactNode;
  children?: ReactNode;
}) {
  const mine = m.author === me;
  const { shown, toggle } = useReactions(m.reactions, me, onReact);
  // Kept from the row's first render: the page lets the welcome come in only once.
  const [revealing] = useState(reveal);
  const body = m.deleted ? <p className="message-gone">Message deleted</p> : <Markdown text={m.text} />;
  return (
    <li id={`m-${m.id}`} data-n={m.n} data-id={m.id} className={`message${run ? " is-run" : ""}${flash ? " is-flash" : ""}`} tabIndex={-1}>
      {m.reply && (
        <button type="button" className="quote" onClick={() => onJump(m.reply!.id)}>
          <QuoteBend />
          <b>{quoteName}</b>
          <span>{quoted(m.reply)}</span>
        </button>
      )}
      <div className="message-side">{run ? <time className="message-time-short">{new Date(m.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}</time> : <Avatar name={name} image={image} size={32} />}</div>
      <div className="message-main">
        {!run && (
          <div className="message-head">
            <b>{name}</b>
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
        {children}
      </div>
      {!m.deleted && !editing && (
        <div className="message-tools pill">
          {canWrite && <ReactButton onPick={(emoji) => toggle(emoji, true)} />}
          {canPost && <IconButton icon={ArrowTurnBackwardIcon} label="Reply" onClick={onReply} />}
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
            {isAdmin && (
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

/** A message's words without their Markdown, on one line: a reply's quote. */
const plain = (text: string) =>
  text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~#>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** A message on one line, for a reply and the pinned list: its words, or that it is only files. */
export const quoted = (q: { text: string; files?: number; deleted?: true }) => (q.deleted ? "Message deleted" : plain(q.text) || (q.files === 1 ? "1 file" : q.files ? `${q.files} files` : ""));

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
    if (e.key === "Escape") (e.preventDefault(), onCancel());
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), ready && void onSave(draft));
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

/** What the person writes in a channel, kept per channel while the page is open. */
const drafts = new Map<string, string>();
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

/** Puts a message's words back in its channel's composer, before what was typed since. It never went, so slow mode doesn't count it. */
export function putBack(channel: string, text: string) {
  drafts.set(channel, [text, drafts.get(channel)].filter(Boolean).join("\n"));
  sentAt.delete(channel);
}

function Composer({ channel, slow, returned, replying, replyName, onCancelReply, uploads, dropping, onAttach, onRetryUpload, onRemoveUpload, onSend }: {
  channel: Channel;
  slow: number;
  returned: number;
  replying?: Message;
  replyName: string;
  onCancelReply: () => void;
  uploads: Upload[];
  /** Files are being dragged over the page. */
  dropping: boolean;
  onAttach: (files: File[]) => void;
  onRetryUpload: (u: Upload) => void;
  onRemoveUpload: (u: Upload) => void;
  onSend: (text: string) => void;
}) {
  const [text, setText] = useState(() => drafts.get(channel.id) ?? "");
  const wait = useSlow(channel.id, slow);
  const hint = wait ? `Slow mode: you can write again in ${wait} s` : slow ? `Message #${channel.name} (slow mode: one every ${slow < 60 ? `${slow} s` : `${slow / 60} min`})` : `Message #${channel.name}`;
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  // A message waits for its files: one still uploading, or that didn't, is sent or taken off first.
  const uploading = uploads.some((u) => u.sent < u.size);
  // Words put back before a draft may be too many: they stay here to be cut.
  const long = [...text].length > LIMITS.chars;
  const ready = !uploading && !long && !wait && (!!text.trim() || uploads.length > 0);
  useEffect(() => void drafts.set(channel.id, text), [channel.id, text]);
  // A message put back is in the draft by now.
  useEffect(() => setText(drafts.get(channel.id) ?? ""), [returned]);
  useEffect(() => {
    if (replying) box.current?.focus();
  }, [replying?.id]);
  function send() {
    if (!ready) return;
    if (slow) sentAt.set(channel.id, Date.now());
    onSend(text);
    setText("");
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Escape" && replying) (e.preventDefault(), onCancelReply());
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) (e.preventDefault(), send());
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
        <textarea ref={box} aria-label="Message" rows={1} placeholder={dropping ? "Drop to attach" : hint} maxLength={LIMITS.chars} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} onPaste={onPaste} />
        <IconButton type="submit" icon={ArrowUp02Icon} label={uploading ? "Send, once the files are uploaded" : long ? `Over ${LIMITS.chars.toLocaleString("en")} characters` : wait ? `Send in ${wait} s` : "Send"} className="send" disabled={!ready} />
      </div>
    </form>
  );
}

