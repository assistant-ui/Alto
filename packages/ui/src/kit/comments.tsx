// A thread of comments, and the field one is written in. From Pages.
import { ArrowUp02Icon, Cancel01Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, SmileIcon, SparklesIcon, Tick02Icon, UndoIcon, UserIcon } from "@hugeicons/core-free-icons";
import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import type { CommentEdit } from "../text/lay";
import { agoShort } from "../text/ago";
import { useMinute } from "../text/use-minute";
import { REACTIONS } from "../files/file-rules";
import { commitFirst, composing, escapes } from "../input/keys";
import { Avatar } from "./avatar";
import { Confirm } from "./dialog";
import { LimitedField } from "./field";
import { useGiveBack } from "./give-back";
import { IconButton } from "./icon-button";
import { Item, Menu, Pop } from "./menu";
import { kept, TALK_FIELD, UNSENT } from "./commenting";
import "./comments.css";

const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** `by`: who wrote it, without a `name` where nobody knows it, and `mine` that it was this person, who can change it. `agent`: their assistant wrote it. `at`: when, in ms. `reactions`: for each one given, how many gave it and whether this person did. */
export interface ThreadComment {
  id: string;
  by: { name?: string; image?: string };
  mine?: boolean;
  agent?: boolean;
  at: number;
  edited?: boolean;
  text: string;
  reactions?: { emoji: string; count: number; mine?: boolean }[];
}

/** Who wrote it, as it is said: an agent's is its person's assistant. */
export const commentAuthor = ({ by, mine, agent }: Pick<ThreadComment, "by" | "mine" | "agent">): string => (agent ? (mine ? "Your assistant" : by.name ? `${by.name}'s assistant` : "Assistant") : mine ? "You" : (by.name ?? "Someone"));
/** The face of who wrote it. */
export const CommentFace = ({ by, agent, size = 24 }: Pick<ThreadComment, "by" | "agent"> & { size?: number }) => <Avatar name={by.name} image={by.image} icon={agent ? SparklesIcon : by.name || by.image ? undefined : UserIcon} size={size} />;
/** When it was written, and whether it was changed since. */
export const CommentTime = ({ at, edited }: Pick<ThreadComment, "at" | "edited">) => {
  useMinute();
  return (
    <time dateTime={new Date(at).toISOString()} title={WHEN.format(at)}>
      {agoShort(at)}
      {edited && " · edited"}
    </time>
  );
};

/** Enter sends it, Shift Enter starts a line, Escape gives up, and it grows with its lines. `was`: the words it starts with. `most`: how many characters a comment has at most: one with more waits (LimitedField). `readOnly`: for a person who may not send now, whose words stay. `focus`: it starts with the keyboard, and gives it back as it goes. `refocus`: to what, where what had it is gone (useGiveBack). `keep`: a name its words are kept under until they are sent, cleared or given up, for when it is drawn again on this page. */
export function CommentField({ label, was: initial = "", focus, most, readOnly, refocus, keep, onSend, onCancel }: { label: string; was?: string; focus?: boolean; most?: number; readOnly?: boolean; refocus?: () => HTMLElement | null; keep?: string; onSend: (text: string, from: string) => void; onCancel?: () => void }) {
  const draft = keep ? kept.get(keep) : undefined;
  const [was] = useState(draft?.from ?? initial);
  const [text, setWords] = useState(draft?.text ?? was);
  const setText = (to: string) => (setWords(to), keep && (to.trim() && to.trim() !== was ? kept.set(keep, { text: to, from: was }) : kept.delete(keep)));
  const cancel = onCancel && (() => (setText(was), onCancel()));
  const field = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  // Only one that opened with the keyboard. Not Reply: somebody else may delete the thread, and what is typed on would go in the page.
  useGiveBack(focus ? form : undefined, refocus);
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 126)}px`;
    // Read-only, it may be hidden, where it has no height to measure (comments.css).
  }, [text, readOnly]);
  useLayoutEffect(() => {
    if (!focus) return;
    field.current!.focus({ preventScroll: true });
    field.current!.setSelectionRange(text.length, text.length);
  }, []);
  const { length } = text.trim();
  const long = most !== undefined && length > most;
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (long || readOnly) return;
    if (!text.trim() || text.trim() === was) return cancel?.();
    onSend(text.trim(), was);
    setText("");
  };
  return (
    <form ref={form} className={TALK_FIELD} {...{ [UNSENT]: text.trim() && text.trim() !== was ? "" : undefined }} onSubmit={send}>
      <LimitedField length={length} most={most}>
        <textarea
          ref={field}
          rows={1}
          aria-label={label}
          placeholder={label}
          aria-invalid={long || undefined}
          value={text}
          readOnly={readOnly}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === "Enter" && !e.shiftKey) commitFirst(e) || (e.preventDefault(), send());
            else if (escapes(e) && cancel) (e.stopPropagation(), cancel());
          }}
        />
        {/* A touch screen has no Escape, and this field no longer sends. A reply's words would hold every restart (commenting). */}
        {readOnly && (cancel || text.trim()) && <IconButton icon={Cancel01Icon} label="Cancel" onClick={cancel ?? (() => setText(""))} />}
        <IconButton type="submit" icon={ArrowUp02Icon} label="Send" className="send" disabled={!length || long || readOnly} />
      </LimitedField>
    </form>
  );
}

/** The first comment, its answers, and a field to answer in. Each `on` is there for who can do it: with none of them it is only read. The first one's tick settles the thread, or opens it again. `me`: this person, whose face stands by the field. `on`: what it is about, as "the page", for the question before a delete. `most`: how many characters a comment holds. `keep`: the thread's own id, for a reply or an edit that isn't sent to be there when it is opened again. `onRemove`: `seen` are the comments that were there as Delete asked; `before` holds their words then. */
export function CommentThread({ comments, resolved, me, on, most, keep, onReply, onResolve, onReact, onEdit, onRemove }: {
  comments: ThreadComment[];
  resolved?: boolean;
  me: ThreadComment["by"];
  on?: string;
  most?: number;
  keep?: string;
  onReply?: (text: string) => void;
  onResolve?: (resolved: boolean) => void;
  onReact?: (id: string, emoji: string) => void;
  onEdit?: (edit: CommentEdit) => void;
  onRemove?: (id: string, seen: string[], before: ThreadComment[]) => void;
}) {
  const [editing, setEditing] = useState<string>();
  /** The one Delete asks about, and what was in the thread as it began to ask. */
  const [removing, setRemoving] = useState<{ id: string; before: ThreadComment[] }>();
  const thread = removing?.id === comments[0]?.id;
  const self = useRef<HTMLDivElement>(null);
  return (
    <div ref={self} className="talk" role="group" aria-label="Comments">
      {comments.map(({ id, by, mine, agent, at, edited, text, reactions = [] }, i) => (
        <article key={id} className="talk-note" data-note={id}>
          <CommentFace by={by} agent={agent} />
          <div>
            <header>
              <strong>{commentAuthor({ by, mine, agent })}</strong>
              <CommentTime at={at} edited={edited} />
              <span className="talk-acts">
                {i === 0 && onResolve && <IconButton icon={resolved ? UndoIcon : Tick02Icon} label={resolved ? "Open again" : "Resolve"} onClick={() => onResolve(!resolved)} />}
                {onReact && (
                  <Pop label="React" align="end" trigger={<IconButton icon={SmileIcon} label="React" />}>
                    {(close) => (
                      <div className="talk-reacts" role="group" aria-label="React">
                        {REACTIONS.map((emoji) => (
                          <button key={emoji} type="button" aria-pressed={reactions.some((r) => r.emoji === emoji && r.mine)} onClick={() => (close(), onReact(id, emoji))}>
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </Pop>
                )}
                {mine && (onEdit || onRemove) && (
                  <Menu label="More" width={180} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" />}>
                    {onEdit && <Item icon={PencilEdit02Icon} onSelect={() => setEditing(id)}>Edit comment</Item>}
                    {onRemove && <Item icon={Delete02Icon} danger onSelect={() => setRemoving({ id, before: comments })}>{i === 0 ? "Delete thread" : "Delete comment"}</Item>}
                  </Menu>
                )}
              </span>
            </header>
            {editing === id ? <CommentField label="Comment" was={text} keep={keep && `${keep} ${id}`} focus most={most} readOnly={!onEdit} refocus={() => self.current?.querySelector<HTMLElement>(`[data-note="${CSS.escape(id)}"] [aria-label="More"]`) ?? null} onSend={(to, from) => (setEditing(undefined), onEdit!({ id, text: to, from }))} onCancel={() => setEditing(undefined)} /> : <p>{text}</p>}
            {reactions.length > 0 && (
              <div className="talk-given">
                {reactions.map(({ emoji, count, mine }) => (
                  <button key={emoji} type="button" aria-label={`${emoji} ${count}`} aria-pressed={!!mine} disabled={!onReact} onClick={() => onReact!(id, emoji)}>
                    {emoji}
                    <span>{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </article>
      ))}
      {/* Hidden while it can't be answered in and holds no words to keep (comments.css). */}
      <div className="talk-note">
        <CommentFace by={me} />
        <CommentField label="Reply…" keep={keep} most={most} readOnly={!onReply || resolved} onSend={(text) => onReply!(text)} />
      </div>
      <Confirm open={removing !== undefined} onOpenChange={(to) => !to && setRemoving(undefined)} title={thread ? "Delete this thread?" : "Delete this comment?"} action="Delete" onAction={() => onRemove!(removing!.id, removing!.before.map((c) => c.id), removing!.before)}>
        {`${thread ? "The comment and its replies go" : "It goes"} for everyone${on ? ` on ${on}` : ""}, and can't be brought back.`}
      </Confirm>
    </div>
  );
}
