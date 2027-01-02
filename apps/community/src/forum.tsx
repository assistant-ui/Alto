// A forum channel: its posts as rows in a card, the most recently active or the newest first, narrowed by tag; and the
// dialogs that make a post, or name a thread and tag a post. A post opens beside the channel, as every thread does.
import { Clock01Icon, FlashIcon, SquareLock01Icon } from "@hugeicons/core-free-icons";
import { Icon, Segments, TooLong } from "alto-ui/kit";
import { ago } from "alto-ui/ago";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useRef, useState } from "react";
import { LIMITS, sameWords, type Channel, type PostWords, type Thread } from "../shared/community";
import { DialogTextField, FormDialog, TagPicker } from "./form";
import { dropPost, isUnsent, postOf, wordsOf, writePost, type Post } from "./unsent";
import { useMentionPicker, type Mentionable } from "./mentions";

type Sort = "active" | "new";

export function ForumView({ channel, posts, open, read, marks, me, unread, nameOf, canPost, cannotPost, onOpen, onNew, onSeen }: {
  channel: Channel;
  posts: Thread[];
  /** The post open beside the channel. */
  open?: string;
  /** The person's marker in the forum as it opened (the view is the forum's own, made anew for each), and in its posts now. */
  read: number;
  marks: Record<string, number>;
  me?: string;
  unread: (t: Thread) => boolean;
  nameOf: (id: string) => string;
  canPost: boolean;
  cannotPost?: string;
  onOpen: (t: Thread) => void;
  onNew: () => void;
  /** The person has the list in view, its newest post's first message `id`. */
  onSeen: (m: { id: string; n: number }) => void;
}) {
  useMinute();
  const [sort, setSort] = useState<Sort>("active");
  const [picked, setPicked] = useState<string[]>([]);
  const tags = picked.filter((t) => channel.tags.includes(t));
  const { last } = channel;
  const [readFrom] = useState(read);
  /** A post they never opened, with something in it since they last looked at the forum. */
  const isNew = (t: Thread) => marks[t.id] === undefined && !!t.last && t.last.author !== me && t.last.n > readFrom;
  useEffect(() => {
    if (!last) return;
    const look = () => document.visibilityState === "visible" && onSeen(last);
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, [last?.id]);
  const at = (t: Thread) => (sort === "new" ? t.at : (t.last?.at ?? t.at));
  const shown = posts.filter((t) => tags.every((tag) => t.tags.includes(tag))).sort((a, b) => at(b) - at(a));
  return (
    <div className="stream">
      <div className="stream-scroll">
        <div className="stream-column">
          <div className="forum-bar">
            <div className="forum-sort">
              <Segments<Sort> label="Sort" value={sort} options={[{ value: "active", label: "Recently active", icon: FlashIcon }, { value: "new", label: "Newest", icon: Clock01Icon }]} onChange={setSort} />
            </div>
            <TagPicker tags={channel.tags} picked={tags} onPick={setPicked} label="Show posts with" />
            {canPost && (
              <button type="button" className="solid-btn" onClick={onNew}>
                New post
              </button>
            )}
          </div>
          {!canPost && cannotPost && <p className="quiet forum-note">{cannotPost}</p>}
          {shown.length ? (
            <ul className="card posts" aria-label={`Posts in #${channel.name}`}>
              {shown.map((t) => (
                <li key={t.id}>
                  <button type="button" data-unread={unread(t) || isNew(t) || undefined} aria-current={t.id === open || undefined} onClick={() => onOpen(t)}>
                    <span className="post-title">
                      {t.locked && <Icon name={SquareLock01Icon} size={14} />}
                      <span>{t.title}</span>
                      {(unread(t) || isNew(t)) && <span className="sr-only">, unread</span>}
                    </span>
                    <TagList thread={t} tags={channel.tags} />
                    <span className="post-about">{`${nameOf(t.by)} · ${replies(t.count)} · ${ago(at(t))}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="quiet">{posts.length ? "No posts with these tags." : canPost ? "No posts yet. Make the first one." : "No posts yet."}</p>
          )}
        </div>
      </div>
    </div>
  );
}

/** "No replies", "1 reply", "12 replies". */
export const replies = (n: number) => (n === 0 ? "No replies" : n === 1 ? "1 reply" : `${n} replies`);

/** A post's marks: that it is solved, and those of its tags the forum still has. */
export function TagList({ thread, tags }: { thread: Thread; tags: string[] }) {
  const has = thread.tags.filter((t) => tags.includes(t));
  if (!thread.solved && !has.length) return null;
  return (
    <span className="post-tags">
      {thread.solved && <span className="tag is-solved">Solved</span>}
      {has.map((t) => (
        <span key={t} className="tag">
          {t}
        </span>
      ))}
    </span>
  );
}

function useTitle(was: string, to: string) {
  const [title, setTitle] = useState(was);
  const length = [...title.trim()].length;
  return {
    title,
    ready: length > 0 && length <= LIMITS.title,
    field: <DialogTextField label="Title" autoFocus most={LIMITS.title} length={length} to={to} value={title} onChange={(e) => setTitle(e.target.value)} />,
  };
}

/** Makes a post in a forum. One that fails keeps what was written, and goes under the same id when tried again. */
export function PostDialog({ channel, threads, mentionable, onPost, onLost, onClose }: { channel: Channel; threads: Thread[]; mentionable: Mentionable[]; /** `sent`: what it said when it was sent before. "again": the post under its id is somebody else's doing now, so it can only go as another. */ onPost: (post: Post, sent: PostWords[]) => Promise<"posted" | "again" | "failed">; /** It failed, or nobody knows, once the person had closed the dialog: its words. */ onLost: (text: string) => void; onClose: () => void }) {
  // Empty when the list has the post, as it was kept.
  const [was] = useState(() => {
    const post = postOf(channel.id);
    return post && isUnsent(post, (id) => threads.some((t) => t.id === id)) ? post : undefined;
  });
  const { title, ready, field } = useTitle(was?.title ?? "", "post it");
  const [tags, setTags] = useState(was?.tags ?? []);
  const [text, setText] = useState(was?.text ?? "");
  const box = useRef<HTMLTextAreaElement>(null);
  const { length } = [...text];
  const mention = useMentionPicker(box, text, setText, mentionable);
  // It stays when this only goes as its forum does, which takes it (useSend).
  const words = wordsOf({ title, tags, text });
  // Once it was sent the file may have it, so it keeps its id whatever is changed: posting it changes that post. Before, a
  // change makes it another draft, with an id of its own: another window may have read this one back.
  const draft = useRef<Post>(was ?? { id: crypto.randomUUID(), title, tags, text });
  useEffect(() => {
    const { sent, ...before } = draft.current;
    const changed = before.title !== title || before.tags !== tags || before.text !== text;
    if (changed) draft.current = { id: sent ? before.id : crypto.randomUUID(), title, tags, text, ...(sent && { sent }) };
    writePost(channel.id, draft.current, changed);
  }, [title, tags, text]);
  const closed = useRef(false);
  const close = () => {
    closed.current = true;
    dropPost(channel.id, draft.current);
    onClose();
  };
  const post = async () => {
    const { id, sent = [] } = draft.current;
    const said = ({ title, tags, text }: PostWords) => ({ title, tags: tags.filter((t) => channel.tags.includes(t)), text });
    const now = said({ title, tags, text });
    draft.current = { ...draft.current, sent: sent.some((words) => sameWords(words, now)) ? sent : [...sent, now] };
    writePost(channel.id, draft.current, true);
    const went = await onPost({ ...now, id }, sent);
    if (went !== "posted" && closed.current) onLost(words);
    else if (went === "again") {
      const { sent: _, ...rest } = draft.current;
      writePost(channel.id, (draft.current = { ...rest, id: crypto.randomUUID() }), true);
    }
    // What was typed while it was on its way isn't there yet: the next press changes the post to it.
    return went === "posted" && sameWords(said(draft.current), now);
  };
  return (
    <FormDialog title={`New post in #${channel.name}`} action="Post" width={520} ready={ready && !!text.trim() && length <= LIMITS.chars} onClose={close} onSubmit={post} editableWhileSaving>
      {field}
      {channel.tags.length > 0 && (
        <div className="panel-named">
          <span>Tags</span>
          <TagPicker tags={channel.tags} picked={tags} onPick={setTags} label="Tags" />
        </div>
      )}
      <label className="panel-named">
        <span>Message</span>
        <span className="field">
          <textarea ref={box} rows={6} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={mention.onKey} {...mention.props} />
        </span>
        <TooLong length={length} most={LIMITS.chars} to="post it" />
      </label>
      {mention.list}
    </FormDialog>
  );
}

/** A thread's title, and a post's tags. */
export function ThreadDialog({ name, was, wasTags, tags, action, onSave, onClose }: { name: string; was: string; wasTags?: string[]; tags?: string[]; action: string; onSave: (title: string, tags: string[]) => Promise<boolean>; onClose: () => void }) {
  const { title, ready, field } = useTitle(was, `${action.toLowerCase()} it`);
  const [picked, setPicked] = useState(wasTags ?? []);
  return (
    <FormDialog title={name} action={action} ready={ready} onClose={onClose} onSubmit={() => onSave(title, picked.filter((t) => tags?.includes(t)))}>
      {field}
      {!!tags?.length && (
        <div className="panel-named">
          <span>Tags</span>
          <TagPicker tags={tags} picked={picked} onPick={setPicked} label="Tags" />
        </div>
      )}
    </FormDialog>
  );
}
