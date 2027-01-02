import type { LiveWorker } from "@alto-os/sdk";
import { ArrowTurnBackwardIcon, BubbleChatIcon, Copy01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, PinIcon, PinOffIcon } from "@hugeicons/core-free-icons";
import { ago } from "alto-ui/ago";
import { dayOf } from "alto-ui/by-day";
import { Avatar, IconButton, Item, LearnMore, Menu, TextReveal } from "alto-ui/kit";
import { Markdown, markdownWorker } from "alto-ui/markdown";
import { isQuick, tooMuch } from "alto-ui/markdown-limits";
import { useWithin } from "alto-ui/use-within";
import { useMinute } from "alto-ui/use-minute";
import { memo, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { quoted, quoteFromTree, quoteText, type Message, type Thread } from "../shared/community";
import { EVERYONE } from "../shared/mentions";
import { AgentFace } from "./agents";
import { EditField, type Pending } from "./composer";
import { MessageFiles } from "./files";
import { replies } from "./forum";
import { markMentions } from "./mentions";
import { ReactButton, Reactions, useReactions } from "./reactions";

const timeOf = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** "3:41 PM" today, "Yesterday 3:41 PM", or a date and time such as "Mar 3, 2025, 3:41 PM". */
export function when(at: number): string {
  const time = timeOf(at);
  const day = dayOf(at);
  if (day === "Today") return time;
  if (day === "Yesterday") return `${day} ${time}`;
  return `${day}, ${time}`;
}

/** Until this quote has been saved, read it with the same limits as the message itself. */
function OldQuote({ source, text, files }: { source: string; text: string; files?: number }) {
  const job = useMemo(() => isQuick(source) || tooMuch(source) ? { now: quoteText(source) } : { ask: { text: source, message: true }, made: quoteFromTree }, [source]);
  const { made } = useWithin<string>(markdownWorker, job);
  return quoted({ text: made ?? text, files });
}

/** What the rows of a stream call, each with its message. */
export type RowActs = {
  onReply: (m: Message) => void;
  onThread?: (m: Message) => void;
  onEdit: (m: Message) => void;
  onTyped: (text: string | undefined) => void;
  onEdited: (m: Message, text: string) => Promise<void>;
  onCancelEdit: (m: Message) => void;
  onDelete: (m: Message) => void;
  onCopy: (text: string) => void;
  onReact: (m: Message, emoji: string, on: boolean) => Promise<unknown>;
  onPin?: (m: Message, on: boolean) => void;
  onJump: (id: string) => void;
  onInvite: () => void;
  problem: (e: unknown) => void;
};

/** One message. A stream has a hundred of them and more, so one isn't drawn again with every message that comes: `acts` holds what to call by then. */
export const MessageRow = memo(function MessageRow({ acts, m, run, apart, name, image, me, canWrite, canReply, canThread, canPin, isAdmin, nameOf, thread, threadUnread, pinned, flash, editing, typed, reveal, quoteName, invite, worker }: {
  acts: RefObject<RowActs>;
  m: Message;
  run: boolean;
  /** It is over the others, whose neighbour it isn't. */
  apart: boolean;
  name: string;
  image?: string;
  me?: string;
  canWrite: boolean;
  canReply: boolean;
  canThread: boolean;
  canPin: boolean;
  isAdmin: boolean;
  nameOf: (id: string) => string;
  /** The thread that started from it. */
  thread?: Thread;
  threadUnread: boolean;
  pinned: boolean;
  flash: boolean;
  editing: boolean;
  /** Its words come in once (the welcome, the first time its owner sees it). */
  reveal: boolean;
  quoteName: string;
  /** What was typed over it before its field opened. */
  typed?: string;
  /** Invite people, under its words. */
  invite: boolean;
  worker: LiveWorker;
}) {
  useMinute();
  const mine = m.author === me;
  // Every row is drawn each minute, and a date is slow to write: once a day will do.
  const today = new Date().toDateString();
  const said = useMemo(() => (run ? timeOf : when)(m.at), [run, m.at, today]);
  const { shown, toggle } = useReactions(m.reactions, me, (emoji, on) => acts.current.onReact(m, emoji, on));
  const own = useRef<Acts>(null!);
  own.current = { onReact: (emoji) => toggle(emoji, true), onReply: () => acts.current.onReply(m), onThread: () => acts.current.onThread?.(m), onEdit: () => acts.current.onEdit(m), onCopy: () => acts.current.onCopy(m.text), onPin: (on) => acts.current.onPin?.(m, on), onDelete: () => acts.current.onDelete(m) };
  // Kept from the row's first render: the page lets the welcome come in only once.
  const [revealing] = useState(reveal);
  // When the stream slides, fresh arrays with the same names should reuse the Markdown step.
  const mentionNames = JSON.stringify(m.mentions?.map((x) => x.as));
  const marks = useMemo(() => m.mentions && [markMentions(m.mentions)], [mentionNames]);
  const body = m.deleted ? <p className="message-gone">Message deleted</p> : <Markdown message text={m.text} rehype={marks} />;
  const mentionsMe = !mine && m.mentions?.some((x) => x.id === me || x.id === EVERYONE);
  return (
    <li data-n={m.n} data-id={m.id} data-apart={apart || undefined} className={`message${run ? " is-run" : ""}${mentionsMe ? " is-mention" : ""}${flash ? " is-flash" : ""}`} tabIndex={-1}>
      {m.reply && (
        <button type="button" className="quote" onClick={() => acts.current.onJump(m.reply!.id)}>
          <QuoteBend />
          <b>{quoteName}</b>
          <span>{m.reply.source ? <OldQuote key={m.reply.source} source={m.reply.source} text={m.reply.text} files={m.reply.files} /> : quoted(m.reply)}</span>
        </button>
      )}
      <div className="message-side">{run ? <time className="message-time-short">{said}</time> : m.authorKind === "agent" ? <AgentFace name={name} size={32} /> : <Avatar name={name} image={image} size={32} />}</div>
      <div className="message-main">
        {!run && (
          <div className="message-head">
            <b>{name}</b>
            {m.authorKind === "agent" && <span className="tag">Agent</span>}
            <time>{said}</time>
            {pinned && <small>Pinned</small>}
          </div>
        )}
        {editing ? (
          <EditField text={m.text} typed={typed} onTyped={(text) => acts.current.onTyped(text)} blank={!!m.files} onSave={(text) => acts.current.onEdited(m, text)} onCancel={() => acts.current.onCancelEdit(m)} />
        ) : (
          <div className="message-text">
            {revealing ? <TextReveal>{body}</TextReveal> : body}
            {m.editedAt && !m.deleted && <small className="edited">(edited)</small>}
          </div>
        )}
        {m.files && <MessageFiles files={m.files} worker={worker} problem={(e) => acts.current.problem(e)} />}
        <Reactions shown={shown} me={me} nameOf={nameOf} onToggle={canWrite ? toggle : undefined} />
        {thread && (
          <LearnMore className="thread-link" data-unread={threadUnread || undefined} onClick={canThread ? () => acts.current.onThread?.(m) : undefined}>
            {thread.last && thread.count ? `${replies(thread.count)}, last ${ago(thread.last.at)}` : thread.title}
            {threadUnread && <span className="sr-only">, new replies</span>}
          </LearnMore>
        )}
        {invite && (
          <button type="button" className="solid-btn invite" onClick={() => acts.current.onInvite()}>
            Invite people
          </button>
        )}
      </div>
      {!m.deleted && !editing && <Tools acts={own} canReact={canWrite} canReply={canReply} canThread={canThread} hasThread={!!thread} canEdit={mine} canCopy={!!m.text} canPin={canPin} pinned={pinned} canDelete={mine || isAdmin} />}
    </li>
  );
});

type Acts = { onReact: (emoji: string) => void; onReply: () => void; onThread: () => void; onEdit: () => void; onCopy: () => void; onPin: (on: boolean) => void; onDelete: () => void };

/** What a message's row offers to do. Its menu and tips are most of what a row costs to draw, so it isn't drawn again with the row each minute: `acts` holds what to call by then. */
const Tools = memo(function Tools({ acts, canReact, canReply, canThread, hasThread, canEdit, canCopy, canPin, pinned, canDelete }: { acts: RefObject<Acts>; canReact: boolean; canReply: boolean; canThread: boolean; hasThread: boolean; canEdit: boolean; canCopy: boolean; canPin: boolean; pinned: boolean; canDelete: boolean }) {
  return (
    <div className="message-tools pill">
      {canReact && <ReactButton onPick={(emoji) => acts.current.onReact(emoji)} />}
      {canReply && <IconButton icon={ArrowTurnBackwardIcon} label="Reply" onClick={() => acts.current.onReply()} />}
      {canThread && <IconButton icon={BubbleChatIcon} label={hasThread ? "Open thread" : "Start a thread"} onClick={() => acts.current.onThread()} />}
      <Menu label="Message" align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
        {canEdit && (
          <Item icon={PencilEdit02Icon} onSelect={() => acts.current.onEdit()}>
            Edit
          </Item>
        )}
        {canCopy && (
          <Item icon={Copy01Icon} onSelect={() => acts.current.onCopy()}>
            Copy text
          </Item>
        )}
        {canPin && (
          <Item icon={pinned ? PinOffIcon : PinIcon} onSelect={() => acts.current.onPin(!pinned)}>
            {pinned ? "Unpin" : "Pin"}
          </Item>
        )}
        {canDelete && (
          <Item icon={Delete02Icon} danger onSelect={() => acts.current.onDelete()}>
            Delete
          </Item>
        )}
      </Menu>
    </div>
  );
});

/** A message still on its way, or failed to send, shown under the stream's newest. */
export function PendingRow({ p, name, image, files, onRetry }: { p: Pending; name: string; image?: string; files?: ReactNode; onRetry: (p: Pending) => void }) {
  return (
    <li className={`message${p.status === "failed" ? " is-failed" : " is-sending"}`}>
      <div className="message-side">
        <Avatar name={name} image={image} size={32} />
      </div>
      <div className="message-main">
        <div className="message-head">
          <b>{name}</b>
        </div>
        <div className="message-text">
          <Markdown message text={p.text} />
        </div>
        {files}
        {p.status === "failed" && (
          <button type="button" className="retry" onClick={() => onRetry(p)}>
            Not sent. Retry
          </button>
        )}
      </div>
    </li>
  );
}

/** The bend over a reply's quote, as Discord draws it. */
const QuoteBend = () => <span className="quote-bend" aria-hidden />;
