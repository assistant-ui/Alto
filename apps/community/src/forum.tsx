// A forum channel: its posts as rows in a card, the most recently active or the newest first, narrowed by tag; and the
// dialogs that make a post, or name a thread and tag a post. A post opens beside the channel, as every thread does.
import { Clock01Icon, FlashIcon, SquareLock01Icon } from "@hugeicons/core-free-icons";
import { Icon, Segments } from "alto-ui/kit";
import { ago } from "alto-ui/ago";
import { useEffect, useRef, useState } from "react";
import { LIMITS, type Channel, type Thread } from "../shared/community";
import { FormDialog } from "./form";
import { unsent } from "./unsent";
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

export function TagPicker({ tags, picked, onPick, label }: { tags: string[]; picked: string[]; onPick: (tags: string[]) => void; label: string }) {
  if (!tags.length) return null;
  return (
    <div className="post-tags" role="group" aria-label={label}>
      {tags.map((t) => (
        <button key={t} type="button" className="tag" aria-pressed={picked.includes(t)} onClick={() => onPick(picked.includes(t) ? picked.filter((x) => x !== t) : [...picked, t])}>
          {t}
        </button>
      ))}
    </div>
  );
}

/** Makes a post in a forum. One that fails keeps what was written, and trying again never makes two. */
export function PostDialog({ channel, mentionable, onPost, onClose }: { channel: Channel; mentionable: Mentionable[]; onPost: (dialog: string, title: string, tags: string[], text: string) => Promise<boolean>; onClose: () => void }) {
  const dialog = useRef(crypto.randomUUID()).current;
  const [title, setTitle] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [text, setText] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const mention = useMentionPicker(box, text, setText, mentionable);
  // It stays when this only goes as its forum does, which takes it (main.tsx).
  useEffect(() => unsent.type("post", channel.id, [title, text].filter((t) => t.trim()).join("\n")), [title, text]);
  const close = () => {
    unsent.type("post", channel.id);
    onClose();
  };
  return (
    <FormDialog title={`New post in #${channel.name}`} action="Post" width={520} ready={!!title.trim() && !!text.trim()} onClose={close} onSubmit={() => onPost(dialog, title, tags.filter((t) => channel.tags.includes(t)), text)}>
      <label className="panel-named">
        <span>Title</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} />
        </span>
      </label>
      {channel.tags.length > 0 && (
        <div className="panel-named">
          <span>Tags</span>
          <TagPicker tags={channel.tags} picked={tags} onPick={setTags} label="Tags" />
        </div>
      )}
      <label className="panel-named">
        <span>Message</span>
        <span className="field">
          <textarea ref={box} rows={6} maxLength={LIMITS.chars} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={mention.onKey} {...mention.props} />
        </span>
      </label>
      {mention.list}
    </FormDialog>
  );
}

/** A thread's title, and a post's tags. */
export function ThreadDialog({ name, was, wasTags, tags, action, onSave, onClose }: { name: string; was: string; wasTags?: string[]; tags?: string[]; action: string; onSave: (title: string, tags: string[]) => Promise<boolean>; onClose: () => void }) {
  const [title, setTitle] = useState(was);
  const [picked, setPicked] = useState(wasTags ?? []);
  return (
    <FormDialog title={name} action={action} ready={!!title.trim()} onClose={onClose} onSubmit={() => onSave(title, picked.filter((t) => tags?.includes(t)))}>
      <label className="panel-named">
        <span>Title</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.title} value={title} onChange={(e) => setTitle(e.target.value)} />
        </span>
      </label>
      {!!tags?.length && (
        <div className="panel-named">
          <span>Tags</span>
          <TagPicker tags={tags} picked={picked} onPick={setPicked} label="Tags" />
        </div>
      )}
    </FormDialog>
  );
}
