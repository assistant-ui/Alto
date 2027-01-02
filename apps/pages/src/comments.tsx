// The comments beside a page, after Agentbase's Space: a comment is about some words, which stay marked on the page
// with the face of who wrote it in the margin beside them. A press on the words or the face opens the thread in a
// card right there: its comments with what is done to each, and a field to answer in. A new one is written in a card
// at the words too. The Comments panel is the list of the threads, which goes to one. The comments are the file's
// (doc.ts's Comment); main.tsx hands them over and sends what is done here as commands.
import { Search01Icon } from "@hugeicons/core-free-icons";
import { markOf } from "alto-ui/as-seen";
import { nameMatch } from "alto-ui/find";
import { escapes } from "alto-ui/keys";
import type { CommentEdit } from "alto-ui/lay";
import { commentAuthor, CommentFace, CommentField, CommentThread, CommentTime, Icon, type ThreadComment } from "alto-ui/kit";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { nearestQuote } from "../shared/comments";
import { COMMENTS, type Comment } from "../shared/doc";
import { usePlaced } from "./placed";
import { offsetOf, rangeOf, wordsOf } from "./words";
import "./comments.css";

/** Who wrote a comment, as the page knows them: their id, their name and picture where Alto gives them, and whether they are this page's own person. */
export type Writer = { id: string; name?: string; image?: string; me: boolean };
/** The words a new thread is about: some of a block's, which the person selected, and how far into the block they begin. */
export type About = { block: string; quote?: string; from?: number };

/** A comment as the kit shows it. `me`: this page's own person, whose reactions are marked. */
const shownOf = (c: Comment, by: Writer, me?: string): ThreadComment => ({
  id: c.id,
  by,
  mine: by.me,
  agent: c.agent,
  at: c.at,
  edited: !!c.edited,
  text: c.text,
  reactions: Object.entries(c.reactions ?? {}).flatMap(([emoji, from]) => (from.length ? [{ emoji, count: from.length, mine: !!me && from.includes(me) }] : [])),
});

/** The card a new comment is written in, at the words it is about. `block`: theirs, which it is kept by: the words themselves may change. */
export const Composer = ({ block, readOnly, onSend, onClose }: { block: string; readOnly: boolean; onSend: (text: string) => void; onClose: () => void }) => (
  <div className="pop comment-card is-new" role="dialog" aria-label="New comment">
    <CommentField label="Add a comment…" keep={block} focus most={COMMENTS.text} readOnly={readOnly} onSend={onSend} onCancel={onClose} />
  </div>
);

/** A thread, in the card at the words it is about. `me`: this page's own person. `canEdit`: a viewer reads it, and does nothing to it. */
export const Thread = ({ first, answers, who, me, canEdit, onReply, onResolve, onReact, onEdit, onRemove }: {
  first: Comment;
  answers: Comment[];
  who: (author: string) => Writer;
  me: Writer;
  canEdit: boolean;
  onReply: (text: string) => void;
  onResolve: (resolved: boolean) => void;
  onReact: (id: string, reaction: string) => void;
  onEdit: (edit: CommentEdit) => void;
  onRemove: (id: string, seen: string[], revs: Record<string, string>) => void;
}) => (
  <div className="pop comment-card" role="dialog" aria-label="Comments">
    <CommentThread key={first.id} keep={first.id} comments={[first, ...answers].map((c) => shownOf(c, who(c.author), me.id))} resolved={first.resolved} me={me} on="the page" most={COMMENTS.text} {...(canEdit && { onReply, onResolve, onReact, onEdit })}
      onRemove={canEdit ? (id, seen, before) => {
        const gone = id === first.id ? before : before.filter((c) => c.id === id);
        onRemove(id, seen, Object.fromEntries(gone.map((c) => [c.id, markOf(c.text)])));
      } : undefined}
    />
  </div>
);

/** How many characters words have that aren't white space: a quote's white space is folded, a block's isn't. */
const inked = (text: string) => text.replace(/\s+/g, "").length;
/**
 * Where some words are on the page, as a range over its text: in the block they begin in, the place they are found
 * nearest to `from`, else from there on into the blocks after it, which `after` gives one by one. A quote has one space
 * wherever the words had any white space, a line break and a block's end too.
 */
function rangeIn(row: HTMLElement, after: () => Iterable<HTMLElement>, quote: string, from = 0): Range | undefined {
  let { text, parts } = wordsOf(row);
  /** The words begin in the comment's own block: what begins after it is another place. */
  const own = text.length;
  const nearest = () => nearestQuote(text, quote, from, own);
  let found = nearest();
  if (!found) {
    // Over more than this block: the next ones, as many as the quote can reach into.
    const most = inked(quote);
    let more = 0;
    parts = [...parts];
    for (const next of after()) {
      if (more >= most) break;
      const own = wordsOf(next);
      text += "\n";
      for (const part of own.parts) parts.push({ ...part, from: part.from + text.length });
      text += own.text;
      more += inked(own.text);
    }
    found = nearest();
  }
  return found && rangeOf(parts, found.index, found.index + found.long);
}
/** How far into a block's words the selection begins. */
export function offsetIn(row: HTMLElement, selection: Selection): number {
  if (!selection.rangeCount) return 0;
  const picked = selection.getRangeAt(0);
  return offsetOf(row, picked.startContainer, picked.startOffset);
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
    // With no comment to place the page isn't read, which would have the browser lay it out.
    const base = threads.length || about ? layer.current?.getBoundingClientRect() : new DOMRect();
    if (!base) return;
    const next: Record<string, Spot> = {};
    const all: Range[] = [];
    const on: Range[] = [];
    marked.current.clear();
    /** The page's blocks in their order, read once, and only for a comment whose words aren't in its own block. */
    let rows: HTMLElement[] | undefined;
    /** The blocks after one, none inside the one before it. */
    function* after(row: HTMLElement) {
      rows ??= [...(root.current?.querySelectorAll<HTMLElement>(".blk[data-id]") ?? [])];
      let last = row;
      for (let i = rows.indexOf(row) + 1; i > 0 && i < rows.length; i++) if (!last.contains(rows[i]!)) yield (last = rows[i]!);
    }
    const spot = (key: string, block: string | undefined, quote: string | undefined, from: number | undefined, strong: boolean) => {
      const row = block ? el(block) : undefined;
      if (!row) return;
      const range = quote ? rangeIn(row, () => after(row), quote, from) : undefined;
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
  usePlaced(root, place);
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
      if (!escapes(e) || (e.target as Element).closest?.(own)) return;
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
            <button key={on[0]!.id} type="button" className="comment-marker" aria-label={on.length > 1 ? `${on.length} comment threads` : `Comment by ${commentAuthor(shownOf(on[0]!, by))}`} aria-pressed={on.some((t) => t.id === active)} style={{ top }} onClick={() => onOpen((on.find((t) => t.id !== active) ?? on[0]!).id)}>
              <CommentFace by={by} agent={on[0]!.agent} size={22} />
              {on.length > 1 && <span>{on.length}</span>}
            </button>
          );
        })}
      {card && (
        // Escape in the card, where no field of its took it, puts the card away.
        <div ref={holder} className="comment-place" data-under={beside ? undefined : ""} style={{ top: at ? (beside ? at.top - 12 : at.bottom + 8) : 0 }} onKeyDown={(e) => escapes(e) && (e.stopPropagation(), onClose())}>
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
  const said = finding ? find.trim() : "";
  const found = (first: Comment) => !said || [first, ...answers(first)].some((c) => nameMatch(`${c.text}\n${c.quote ?? ""}\n${commentAuthor(shownOf(c, who(c.author)))}`, said) !== undefined);
  const shown = firsts.filter(found).reverse();
  const rows = (list: Comment[]) =>
    list.map((first) => {
      const by = who(first.author);
      const n = answers(first).length;
      return (
        <li key={first.id}>
          <button type="button" className="comments-row" data-settled={first.resolved ? "" : undefined} onClick={() => onOpen(first.id)}>
            <CommentFace by={by} agent={first.agent} />
            <span className="comments-body">
              <span className="comment-head">
                <span className="comment-name">{commentAuthor(shownOf(first, by))}{first.resolved && <span className="sr-only">, resolved</span>}</span>
                <CommentTime at={first.at} edited={!!first.edited} />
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
          {/* A search field empties itself at Esc: not at one that only ends the word macOS completes. */}
          <input type="search" aria-label="Search comments" placeholder="Search comments" autoComplete="off" autoFocus value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => e.key === "Escape" && !escapes(e) && e.preventDefault()} />
        </label>
      )}
      {shown.some((c) => !c.resolved) ? (
        <ul className="comments-list">{rows(shown.filter((c) => !c.resolved))}</ul>
      ) : (
        <p className="comments-none">{said ? (shown.length ? "Only resolved threads match." : "No comments match.") : firsts.length ? "Every thread is resolved." : canEdit ? "No comments yet. Select some words on the page and choose Comment." : "No comments yet."}</p>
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
