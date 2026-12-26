// The comments beside a page, after Agentbase's Space: a comment is about some words, which stay marked on the page
// with the face of who wrote it in the margin beside them. A press on the words or the face opens the thread in a
// card right there: its comments with what is done to each, and a field to answer in. A new one is written in a card
// at the words too. The Comments panel is the list of the threads, which goes to one. The comments are the file's
// (doc.ts's Comment); main.tsx hands them over and sends what is done here as commands.
import { ArrowUp02Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, Search01Icon, SmileIcon, SparklesIcon, Tick02Icon, UndoIcon, UserIcon } from "@hugeicons/core-free-icons";
import { Avatar, Confirm, Icon, IconButton, Item, Menu, Pop } from "alto-ui/kit";
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { COMMENTS, REACTIONS, type Comment } from "../backend/src/doc";
import "./comments.css";

/** Who wrote a comment, as the page knows them: their id, their name and picture where Alto gives them, and whether they are this page's own person. */
export type Writer = { id: string; name?: string; image?: string; me: boolean };
/** The words a new thread is about: some of a block's, which the person selected, and how far into the block they begin. */
export type About = { block: string; quote: string; from?: number };

/** Who a comment is by, as it is said: an agent's is its person's assistant. */
const nameOf = (c: Comment, by: Writer) => (c.agent ? (by.me ? "Your assistant" : by.name ? `${by.name}'s assistant` : "Assistant") : by.me ? "You" : (by.name ?? "Someone"));
/** A day and its time, in full, for the moment a comment says only roughly. */
const WHEN = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
const DAY = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
/** How long ago, in a few letters: a thread's head has little room beside its name and what is done to it. */
function short(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  if (s < 45) return "just now";
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)}d ago`;
  return DAY.format(ms);
}

const Face = ({ comment, by, size }: { comment?: Comment; by: Writer; size: number }) =>
  comment?.agent ? <Avatar icon={SparklesIcon} size={size} /> : <Avatar name={by.name} image={by.image} icon={by.name || by.image ? undefined : UserIcon} size={size} />;

/** Who wrote a comment and how long ago. */
const Head = ({ comment, by }: { comment: Comment; by: Writer }) => (
  <>
    <span className="comment-name">{nameOf(comment, by)}</span>
    <time className="comment-time" dateTime={new Date(comment.at).toISOString()} title={WHEN.format(comment.at)}>
      {short(comment.at)}
      {comment.edited ? " · edited" : ""}
    </time>
  </>
);

/**
 * The field a comment is written in: Enter sends it, Shift Enter starts a line, Escape gives up (`onCancel`), and it
 * grows with its lines. `was`: the words it starts with, for a comment being changed. `focus`: the keyboard starts here.
 */
function Field({ placeholder, was = "", focus, onSend, onCancel }: { placeholder: string; was?: string; focus?: boolean; onSend: (text: string) => void; onCancel?: () => void }) {
  const [text, setText] = useState(was);
  const node = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const el = node.current!;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 126)}px`;
  }, [text]);
  useLayoutEffect(() => {
    if (!focus) return;
    const el = node.current!;
    el.focus({ preventScroll: true });
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focus]);
  const send = (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim() || text.trim() === was) return onCancel?.();
    onSend(text.trim());
    setText("");
  };
  return (
    <form className="comment-field" onSubmit={send}>
      <textarea
        ref={node}
        rows={1}
        aria-label={placeholder}
        placeholder={placeholder}
        maxLength={COMMENTS.text}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter" && !e.shiftKey) (e.preventDefault(), send());
          else if (e.key === "Escape" && onCancel) (e.stopPropagation(), onCancel());
        }}
      />
      <IconButton type="submit" icon={ArrowUp02Icon} label="Send" className="send" disabled={!text.trim()} />
    </form>
  );
}

/** The card a new comment is written in, at the words it is about. */
export const Composer = ({ onSend, onClose }: { onSend: (text: string) => void; onClose: () => void }) => (
  <div className="pop comment-card" role="dialog" aria-label="New comment">
    <Field placeholder="Add a comment…" focus onSend={onSend} onCancel={onClose} />
  </div>
);

/**
 * A thread, in the card at the words it is about: its comments in order, each with who wrote it and when, what
 * people answered it with, and what can be done to it; then the field to answer in. `me`: this page's own person, whose
 * face stands by that field. `canEdit`: a viewer reads it, and does nothing to it. The first comment's tick settles
 * the thread, or opens it again.
 */
export function Thread({ first, answers, who, me, canEdit, onReply, onResolve, onReact, onEdit, onRemove }: {
  first: Comment;
  answers: Comment[];
  who: (author: string) => Writer;
  me: Writer;
  canEdit: boolean;
  onReply: (text: string) => void;
  onResolve: (resolved: boolean) => void;
  onReact: (id: string, reaction: string) => void;
  onEdit: (id: string, text: string) => void;
  onRemove: (id: string) => void;
}) {
  /** The comment whose words are being changed, and the one being deleted once the person has said so. */
  const [editing, setEditing] = useState<string>();
  const [deleting, setDeleting] = useState<Comment>();
  return (
    <div className="pop comment-card" role="dialog" aria-label="Comments">
      {[first, ...answers].map((c) => {
        const by = who(c.author);
        const given = Object.entries(c.reactions ?? {}).filter(([, from]) => from.length);
        return (
          <div key={c.id} className="comment-msg">
            <Face comment={c} by={by} size={24} />
            <div className="comment-main">
              <div className="comment-head">
                <Head comment={c} by={by} />
                {canEdit && (
                  <span className="comment-acts">
                    {c === first && <IconButton icon={first.resolved ? UndoIcon : Tick02Icon} label={first.resolved ? "Open again" : "Resolve"} size={16} onClick={() => onResolve(!first.resolved)} />}
                    <Pop label="React" align="end" trigger={<IconButton icon={SmileIcon} label="React" size={16} />}>
                      {(close) => (
                        <div className="comment-reacts" role="group" aria-label="React">
                          {REACTIONS.map((r) => (
                            <button key={r} type="button" aria-label={r} aria-pressed={c.reactions?.[r]?.includes(me.id) ?? false} onClick={() => (close(), onReact(c.id, r))}>
                              {r}
                            </button>
                          ))}
                        </div>
                      )}
                    </Pop>
                    {by.me && (
                      <Menu label="More" width={180} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
                        <Item icon={PencilEdit02Icon} onSelect={() => setEditing(c.id)}>
                          Edit comment
                        </Item>
                        <Item icon={Delete02Icon} danger onSelect={() => setDeleting(c)}>
                          {c === first ? "Delete thread" : "Delete comment"}
                        </Item>
                      </Menu>
                    )}
                  </span>
                )}
              </div>
              {editing === c.id ? (
                <Field placeholder="Comment" was={c.text} focus onSend={(text) => (setEditing(undefined), onEdit(c.id, text))} onCancel={() => setEditing(undefined)} />
              ) : (
                <p className="comment-text">{c.text}</p>
              )}
              {given.length > 0 && (
                <div className="comment-given">
                  {given.map(([r, from]) => (
                    <button key={r} type="button" className="comment-reaction" aria-label={`${r} ${from.length}`} aria-pressed={from.includes(me.id)} disabled={!canEdit} onClick={() => onReact(c.id, r)}>
                      {r}
                      <span>{from.length}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        );
      })}
      {canEdit && !first.resolved && (
        <div className="comment-msg">
          <Face by={me} size={24} />
          <Field key={first.id} placeholder="Reply…" onSend={onReply} />
        </div>
      )}
      <Confirm
        open={!!deleting}
        onOpenChange={(to) => !to && setDeleting(undefined)}
        title={deleting?.parent ? "Delete this comment?" : "Delete this thread?"}
        action="Delete"
        onAction={() => deleting && onRemove(deleting.id)}
      >
        {deleting?.parent ? "It goes for everyone on the page, and can't be brought back." : "The comment and its replies go for everyone on the page, and can't be brought back."}
      </Confirm>
    </div>
  );
}

/** Where some words are in a block's element, as a range over its text: the place they are found nearest to `from`. */
function rangeIn(row: HTMLElement, quote: string, from = 0): Range | undefined {
  const text = row.textContent ?? "";
  let start = -1;
  for (let i = text.indexOf(quote); i >= 0; i = text.indexOf(quote, i + 1)) if (start < 0 || Math.abs(i - from) < Math.abs(start - from)) start = i;
  if (start < 0) return undefined;
  const range = document.createRange();
  const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let begun = false;
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const long = node.textContent!.length;
    if (!begun && start < seen + long) (range.setStart(node, start - seen), (begun = true));
    if (begun && start + quote.length <= seen + long) return range.setEnd(node, start + quote.length - seen), range;
    seen += long;
  }
  return undefined;
}
/** How far into a block's words the selection begins. */
export function offsetIn(row: HTMLElement, selection: Selection): number {
  if (!selection.rangeCount) return 0;
  const before = document.createRange();
  before.selectNodeContents(row);
  const picked = selection.getRangeAt(0);
  before.setEnd(picked.startContainer, picked.startOffset);
  return before.toString().length;
}

/** Where a thread's words are on the page, from the layer's own corner: their first line. `found`: the words themselves, not only their block. */
type Spot = { top: number; bottom: number; left: number; right: number; found: boolean };
/** The names the page's styles know the marked words by (the CSS Custom Highlight API): all of them, and the ones whose thread is open. */
const MARK = "pages-comment";
const MARK_ON = "pages-comment-on";

/**
 * What the comments put on the page itself. The words each open thread is about are marked where they stand (a
 * highlight over the editor's own text, which changes nothing in it), stronger for the thread that is open and for the
 * words a new one is being written about. In the margin beside their line is the face of who wrote the thread, which
 * opens it, as a press on the words does. And `card`, the open thread or the new comment, is placed at those words:
 * beside them where there is room, else under their line. Words that have changed since are no longer marked: their
 * thread is beside their block's first line, and one whose block is gone is in the panel alone.
 *
 * `el`: a block's element. `threads`: the open threads' first comments. `about`: the words a new one is about.
 * `active`: the thread that is open. `narrow`: no margin to stand in. `onOpen`, `onClose`: a thread opened, the card put away.
 */
export function Marks({ root, el, threads, about, active, who, narrow, card, onOpen, onClose }: {
  root: { current: HTMLElement | null };
  el: (block: string) => HTMLElement | null | undefined;
  threads: Comment[];
  about?: About;
  active?: string;
  who: (author: string) => Writer;
  narrow: boolean;
  card?: ReactNode;
  onOpen: (id: string) => void;
  onClose: () => void;
}) {
  const layer = useRef<HTMLDivElement>(null);
  const [spots, setSpots] = useState<Record<string, Spot>>({});
  /** Each thread's words as they are marked now, for a press on them. */
  const marked = useRef(new Map<string, Range>());
  const place = () => {
    const base = layer.current?.getBoundingClientRect();
    if (!base) return;
    const next: Record<string, Spot> = {};
    const all: Range[] = [];
    const on: Range[] = [];
    marked.current.clear();
    const spot = (key: string, block: string | undefined, quote: string | undefined, from: number | undefined, strong: boolean) => {
      const row = block ? el(block) : undefined;
      if (!row) return;
      const range = quote ? rangeIn(row, quote, from) : undefined;
      const line = parseFloat(getComputedStyle(row).lineHeight) || 24;
      const box = range?.getClientRects()[0];
      const rest = row.getBoundingClientRect();
      const top = box ? box.top : rest.top + parseFloat(getComputedStyle(row).paddingTop);
      next[key] = { top: Math.round(top - base.top), bottom: Math.round((box ? box.bottom : top + line) - base.top), left: Math.round((box?.left ?? rest.left) - base.left), right: Math.round((box?.right ?? rest.left) - base.left), found: !!range };
      if (!range) return;
      (strong ? on : all).push(range);
      marked.current.set(key, range);
    };
    for (const t of threads) spot(t.id, t.block, t.quote, t.from, t.id === active);
    if (about) spot("new", about.block, about.quote, about.from, true);
    // Where the browser has no highlights of this kind the words go unmarked: the faces in the margin still say where.
    if (typeof Highlight !== "undefined" && CSS.highlights) {
      CSS.highlights.set(MARK, new Highlight(...all));
      CSS.highlights.set(MARK_ON, new Highlight(...on));
    }
    setSpots((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  };
  useLayoutEffect(place);
  useEffect(() => {
    if (!root.current) return;
    const rows = new MutationObserver(place);
    rows.observe(root.current, { childList: true, subtree: true, characterData: true });
    const size = new ResizeObserver(place);
    size.observe(root.current);
    return () => (rows.disconnect(), size.disconnect());
  }, [root.current]);
  useEffect(() => () => void (CSS.highlights?.delete(MARK), CSS.highlights?.delete(MARK_ON)), []);
  // A press on marked words opens their thread: the caret still goes where the press was.
  useEffect(() => {
    const doc = root.current;
    if (!doc) return;
    const press = (e: MouseEvent) => {
      if (!getSelection()?.isCollapsed) return;
      for (const [id, range] of marked.current) {
        if (id === "new") continue;
        if ([...range.getClientRects()].some((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom)) return onOpen(id);
      }
    };
    doc.addEventListener("click", press);
    return () => doc.removeEventListener("click", press);
  }, [root.current, onOpen]);
  // The card goes away at a press outside it, and at Escape. What it opens (a menu, the reactions, the question
  // before a delete) is outside it on the page, and is its own all the same: a press or an Escape there is theirs.
  // Escape from anywhere else is the card's first, before a panel that is open beside it: one press puts one away.
  const shown = !!card;
  useEffect(() => {
    if (!shown) return;
    const own = ".comment-card, .menu, .pop, [role='dialog'], [role='alertdialog']";
    const away = (e: PointerEvent) => !(e.target as Element).closest?.(`${own}, .comment-marker`) && onClose();
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || (e.target as Element).closest?.(own)) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", key, true);
    return () => (document.removeEventListener("pointerdown", away, true), document.removeEventListener("keydown", key, true));
  }, [shown, onClose]);

  const at = spots[about ? "new" : (active ?? "")];
  const holder = useRef<HTMLDivElement>(null);
  // The card is brought into the window where it opens off it.
  useEffect(() => {
    if (shown) holder.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [shown, active, about?.block, about?.quote]);
  // Threads on one line share a face: the first one's, with how many they are.
  const lines = new Map<number, Comment[]>();
  for (const t of threads) if (spots[t.id]) lines.set(spots[t.id]!.top, [...(lines.get(spots[t.id]!.top) ?? []), t]);
  /** Beside the words where the card leaves them in sight, else under their line; a thread with no place on the page is under the title. */
  const beside = !narrow && at && at.right < (layer.current?.offsetWidth ?? 0) - 288;
  return (
    <div ref={layer} className="comment-marks">
      {!narrow &&
        [...lines].map(([top, on]) => {
          const by = who(on[0]!.author);
          return (
            <button key={on[0]!.id} type="button" className="comment-marker" aria-label={on.length > 1 ? `${on.length} comment threads` : `Comment by ${nameOf(on[0]!, by)}`} aria-pressed={on.some((t) => t.id === active)} style={{ top }} onClick={() => onOpen((on.find((t) => t.id !== active) ?? on[0]!).id)}>
              <Face comment={on[0]} by={by} size={22} />
              {on.length > 1 && <span>{on.length}</span>}
            </button>
          );
        })}
      {card && (
        // Escape in the card, where no field of its took it, puts the card away.
        <div ref={holder} className="comment-place" data-under={beside ? undefined : ""} style={{ top: at ? (beside ? at.top - 12 : at.bottom + 8) : 0 }} onKeyDown={(e) => e.key === "Escape" && (e.stopPropagation(), onClose())}>
          {card}
        </div>
      )}
    </div>
  );
}

/**
 * The Comments panel: the page's threads, each as its first comment, the newest first; a press goes to one on the
 * page. Settled threads are under a line that shows them. `finding`: the panel's search is open.
 */
export function Threads({ comments, who, canEdit, finding, onOpen }: { comments: Comment[]; who: (author: string) => Writer; canEdit: boolean; finding: boolean; onOpen: (id: string) => void }) {
  const [find, setFind] = useState("");
  const [settled, setSettled] = useState(false);
  const firsts = comments.filter((c) => !c.parent);
  const answers = (first: Comment) => comments.filter((c) => c.parent === first.id);
  const said = finding ? find.trim().toLowerCase() : "";
  const found = (first: Comment) => !said || [first, ...answers(first)].some((c) => `${c.text}\n${c.quote ?? ""}\n${nameOf(c, who(c.author))}`.toLowerCase().includes(said));
  const shown = firsts.filter(found).reverse();
  const rows = (list: Comment[]) =>
    list.map((first) => {
      const by = who(first.author);
      const n = answers(first).length;
      return (
        <li key={first.id}>
          <button type="button" className="comments-row" data-settled={first.resolved ? "" : undefined} onClick={() => onOpen(first.id)}>
            <Face comment={first} by={by} size={24} />
            <span className="comments-body">
              <span className="comment-head">
                <Head comment={first} by={by} />
              </span>
              {first.quote && <span className="comments-quote">{first.quote}</span>}
              <span className="comments-text">{first.text}</span>
              {n > 0 && <span className="comments-meta">{n === 1 ? "1 reply" : `${n} replies`}</span>}
            </span>
          </button>
        </li>
      );
    });
  return (
    <div className="comments">
      {finding && (
        <label className="comments-search">
          <Icon name={Search01Icon} size={14} />
          <input type="search" aria-label="Search comments" placeholder="Search comments" autoComplete="off" autoFocus value={find} onChange={(e) => setFind(e.target.value)} />
        </label>
      )}
      {shown.some((c) => !c.resolved) ? (
        <ul className="comments-list">{rows(shown.filter((c) => !c.resolved))}</ul>
      ) : (
        <p className="comments-none">{said ? "No comments match." : firsts.length ? "Every thread is resolved." : canEdit ? "No comments yet. Select some words on the page and choose Comment." : "No comments yet."}</p>
      )}
      {shown.some((c) => c.resolved) && (
        <>
          <button type="button" className="comments-settled" aria-expanded={settled} onClick={() => setSettled(!settled)}>
            {shown.filter((c) => c.resolved).length} resolved
          </button>
          {settled && <ul className="comments-list">{rows(shown.filter((c) => c.resolved))}</ul>}
        </>
      )}
    </div>
  );
}
