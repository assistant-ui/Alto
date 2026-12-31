// What the person wrote in a community that its file doesn't have yet: messages on their way, the composers' drafts, words
// typed over a message, a new post. All of it is here, by the channel or thread it is in, so that nothing is left out where
// that is deleted (useSend), or the person removed (Out).
import { KEPT, OWN } from "alto-ui/kept-names";
import { ownKept } from "alto-ui/own-kept";
import { holds, rewritten, shown, type Texts } from "alto-ui/window-texts";
import { sameWords, type Message, type PostWords } from "../shared/community";

/** What the person writes in the streams of this community, by stream, as this page has it. */
let drafts: Drafts = {};
type Drafts = Record<string, string>;
/** By stream, what this page read of its kept draft. */
let seen: Record<string, Texts> = {};
/** Kept, each window's draft of a stream is under the stream and the window's id (alto-ui/window-texts); one from before that under the stream alone. */
const streamOf = (at: string) => at.split("\n")[0]!;
const textsOf = (kept: Drafts, stream: string): Texts => Object.fromEntries(Object.entries(kept).flatMap(([at, text]) => (streamOf(at) === stream ? [[at.slice(stream.length + 1), text]] : [])));
const withTexts = (kept: Drafts, stream: string, texts: Texts): Drafts => ({
  ...Object.fromEntries(Object.entries(kept).filter(([at]) => streamOf(at) !== stream)),
  ...Object.fromEntries(Object.entries(texts).map(([id, text]) => [id ? `${stream}\n${id}` : stream, text])),
});
/** The drafts kept, once this page's one of `stream` says `text`. */
const redrafted = (kept: Drafts, stream: string, text: string, read = seen[stream] ?? {}) => withTexts(kept, stream, rewritten(textsOf(kept, stream), read, text));
const orNone = (kept: Drafts) => (Object.keys(kept).length ? kept : undefined);
/** The message a draft answers. One read back has no `authorKind`: only pressing Reply starts it with an agent's name. */
export type Answered = Pick<Message, "id" | "author"> & Partial<Pick<Message, "authorKind">>;
/** By stream, what its draft answers, and the words it was with then: it counts only while the draft is just those. */
let replies: Replies = {};
type Replies = Record<string, { id: string; author: string; text: string } | undefined>;
let file = "";
/** Two drafts of one stream as one: neither twice. */
const both = (one: string, two: string) => (one.includes(two) ? one : two.includes(one) ? two : `${one}\n${two}`);
const joined = (one: Drafts, two: Drafts) => Object.entries(two).reduce((all, [stream, text]) => ({ ...all, [stream]: both(all[stream] ?? "", text) }), one);
let changed = () => {};
/** Calls `fn` when the drafts are others than the composers show: read back, or gone with a sign-out. */
export const onDrafts = (fn: () => void) => void (changed = fn);
// This browser keeps them too, so a restart of the page loses none, for the person alone (alto-ui/own-kept): a community's
// together, under its file.
const key = () => `drafts:${file}`;
const replyKey = () => `replies:${file}`;
const own = ownKept({
  left() {
    drafts = {};
    seen = {};
    replies = {};
    // Read again, so what is typed from here on is kept again.
    own.kept(key());
    own.kept(replyKey());
    changed();
  },
  known(_, now) {
    if (!file) return;
    const typed = now.get(key()) as Drafts | undefined;
    if (typed) own.change<Drafts>(key(), (_, there) => joined(there ?? {}, typed));
    const answered = now.get(replyKey()) as Replies | undefined;
    if (answered) own.change<Replies>(replyKey(), (_, there) => ({ ...there, ...answered }));
    read();
    if (person) olderDrafts(person);
    changed();
  },
});
/** The page is the community `id`'s: before it is drawn. */
export function openDrafts(id: string) {
  file = id;
  read();
}
function read() {
  const kept = own.kept<Drafts>(key()) ?? {};
  seen = Object.fromEntries([...new Set(Object.keys(kept).map(streamOf))].map((stream) => [stream, textsOf(kept, stream)]));
  drafts = Object.fromEntries(Object.entries(seen).map(([stream, texts]) => [stream, shown(texts)]));
  replies = own.kept<Replies>(replyKey()) ?? {};
}
export const draftOf = (stream: string) => drafts[stream] ?? "";
export const replyOf = (stream: string): Answered | undefined => (replies[stream]?.text === draftOf(stream) ? replies[stream] : undefined);
export function setDraft(stream: string, text: string, to: Answered | undefined) {
  // As it is now: this runs again as it is written.
  const read = seen[stream];
  own.change<Drafts>(key(), (was) => orNone(redrafted(was ?? {}, stream, text, read)));
  drafts = { ...drafts, [stream]: text };
  if (!text) putReply(stream);
  setReply(stream, to);
}
/** What the draft of a stream answers now. Without words it is this page's alone, as the files there are: another window's stays kept. */
export function setReply(stream: string, to?: Answered) {
  const text = draftOf(stream);
  const reply = to && { id: to.id, author: to.author, text };
  replies = text ? putReply(stream, reply) : { ...replies, [stream]: reply };
}
/** Another window's, in other streams, stay. */
function putReply(stream: string, value?: Replies[string]): Replies {
  const to = ({ [stream]: _, ...rest }: Replies): Replies => (value ? { ...rest, [stream]: value } : rest);
  own.change<Replies>(replyKey(), (was) => {
    const next = to(was ?? {});
    return Object.keys(next).length ? next : undefined;
  });
  return to(replies);
}
/** A new post being written, by its forum, kept as the drafts are. `id`: what it is posted under; while the file has a post with that id, posting it again makes no second one. */
export type Post = PostWords & { id: string; /** What it said each time it was sent: the file may have it, saying one of these. None: it never was. */ sent?: PostWords[] };
const POST = () => `post:${file}:`;
const postKey = (forum: string) => POST() + forum;
/** Those in a dialog that is open here. They are this page's, whatever another window makes of the kept one. */
const open: Record<string, Post> = {};
/** One kept on Dec 30, 2026 said only that it was changed after it was sent. None is left after January 30, 2027 (alto-ui/kept). */
const readPost = (p: Post & { later?: unknown }): Post => (p.later && !p.sent ? { ...p, sent: [] } : p);
export const postOf = (forum: string) => {
  const kept = open[forum] ?? own.kept<Post>(postKey(forum));
  return kept && readPost(kept);
};
export const wordsOf = ({ title, text }: PostWords) => [title, text].filter((t) => t.trim()).join("\n");
/** The dialog in `forum` has `post`, none while it says nothing. `changed`: it is kept so. */
export function writePost(forum: string, post: Post, changed: boolean) {
  const has = wordsOf(post) ? post : undefined;
  if (has) open[forum] = has;
  else delete open[forum];
  // Sent, at once: a reload may come before its answer.
  if (changed) own.keep(postKey(forum), has, has?.sent && "now");
}
/** The dialog closed: its post goes. Another one kept since stays, also what another window made of this one. */
export function dropPost(forum: string, post: Post) {
  delete open[forum];
  const there = postOf(forum);
  if (there?.id === post.id && sameWords(there, post)) own.keep(postKey(forum), undefined);
}
/** Whether a kept post has words the file doesn't: `posted` says which ids it has, or had. A post that is there has the only words it was sent with; sent with others after, nobody knows which. */
export const isUnsent = (p: Post, posted: Posted) => !posted(p.id) || (!!p.sent && !(p.sent.length === 1 && sameWords(p.sent[0]!, p)));
/** The words of every new post in `forum` that the file doesn't have: the open dialog's, the kept one, and those from before it was known whose page this is. */
const postWords = (forum: string, posted: Posted) => {
  const posts = [...(open[forum] ? [open[forum]] : []), ...own.every<Post>(postKey(forum)).map(readPost)].filter((p) => isUnsent(p, posted));
  return posts.filter((p, i) => posts.findIndex((q) => q.id === p.id) === i).map(wordsOf);
};
type Posted = (id: string) => boolean;
/** Words typed over a message until they are saved, by the stream it is in. */
const typed: Record<string, Words> = {};
/** `over`: the message, with State's count as they were begun. `told`: what of them the notice of a deletion had, so a save of just that has nothing to add when it is refused. `sent`: the words of them that are being saved. */
export type Words = { text?: string; over?: { message: Message; at?: number }; told?: string; sent?: string };
/** Everything the person wrote on this page that the file doesn't have, by the channel or thread it is in. */
export const unsent = {
  /** The messages on their way. */
  sending: [] as { stream: string; text: string }[],
  /** There are files attached to a message that can still be sent, or words whose place is gone, till their notice is closed. Whatever counts is on the page, with a way to send it or take it off. */
  held: false,
  /** What a message is being changed to; nothing once it was saved or given up. */
  type(stream: string, words?: Words) {
    if (words?.text) typed[stream] = words;
    else delete typed[stream];
  },
  /** What is typed over a message in a stream, for its view as it opens again. While just those are being saved, they are told of there. */
  typing: (stream: string) => (typed[stream] && typed[stream].sent === typed[stream].text ? undefined : typed[stream]),
  /** Words typed over a message that were saved, or said. Those over another one there since stay. */
  edited(stream: string, words: Words) {
    if (typed[stream] === words) delete typed[stream];
  },
  /** The words in a stream that is gone, once: they go with it. */
  take(stream: string, posted: Posted): string {
    const edit = typed[stream];
    if (edit) edit.told = edit.text;
    const words = [...unsent.sending.filter((m) => m.stream === stream).map((m) => m.text), draftOf(stream), edit?.text ?? "", ...postWords(stream, posted)];
    // Each one dropped lets the next come (alto-ui/own-kept).
    for (let post; (post = postOf(stream)); ) dropPost(stream, post);
    unsent.sending = unsent.sending.filter((m) => m.stream !== stream);
    setDraft(stream, "", undefined);
    unsent.type(stream);
    return words.filter((t) => t.trim()).join("\n");
  },
  /** Whether anything is on this page alone, as Alto asks before it restarts the page. A new kind of kept words is counted here. */
  onlyHere: () => unsent.sending.length > 0 || unsent.held || Object.keys(typed).length > 0 || !keepDrafts(),
  /** All of it, for somebody who was removed. */
  all(posted: Posted): string[] {
    const forums = [...new Set([...Object.keys(open), ...own.keys(POST())])];
    return [...unsent.sending.map((m) => m.text), ...Object.values(drafts), ...Object.values(typed).map((w) => w.text ?? ""), ...forums.flatMap((forum) => postWords(forum, posted))].filter((t) => t.trim());
  },
};
// Drafts from before Dec 28, 2026, each under "<file>:<person>:<stream>". None is left after January 28, 2027 (alto-ui/kept).
const OLDER = `${KEPT}${OWN}draft `;
try {
  // Under their first name neither a sign-out nor time reached them. All of the name goes along: whose they are, and where.
  const first = "community:draft:";
  for (const at of Object.keys(localStorage).filter((k) => k.startsWith(first))) {
    const to = OLDER + at.slice(first.length);
    localStorage.setItem(to, JSON.stringify({ value: both(olderAt(to), localStorage.getItem(at)!), at: Date.now() }));
    localStorage.removeItem(at);
  }
} catch {
  // Storage blocked or full: they stay as they are.
}
function olderAt(at: string): string {
  try {
    const { value } = JSON.parse(localStorage.getItem(at) ?? "{}") as { value?: unknown };
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}
/** The host in a file's id, "<host>-<Class>-<key>". */
const hostOf = (id: string) => id.replace(/-[A-Z].*$/, "");
let person: string | undefined;
/** The older ones this page has among its drafts. */
const taken = new Set<string>();
/**
 * Those of the person here, `me` as this community's host knows them, come along, and somebody else's of that host go. A
 * person's id is their host's own: one in a draft of another host says nothing here, so that stays, as theirs in other files do.
 */
export function olderDrafts(me: string) {
  person = me;
  try {
    // Looked for whole: a host's name may have a port, "<host>:<port>-<Class>-<key>".
    const theirs = `${OLDER}${file}:${me}:`;
    const here = Object.keys(localStorage).filter((at) => at.startsWith(OLDER) && hostOf(at.slice(OLDER.length)) === hostOf(file));
    for (const at of here) if (!at.includes(`:${me}:`)) localStorage.removeItem(at);
    const mine = here.filter((at) => at.startsWith(theirs));
    for (const at of mine) {
      // Once: what this page made of it since, sent or changed, counts.
      if (taken.has(at)) continue;
      taken.add(at);
      const stream = at.slice(theirs.length);
      setDraft(stream, both(olderAt(at), draftOf(stream)), replyOf(stream));
    }
    // Only once they are kept under their new name: else again as it is known whose that is (known).
    if (mine.length && keepDrafts()) for (const at of mine) localStorage.removeItem(at);
  } catch {
    // Storage blocked: there are none.
  }
}
/** Before the page restarts: whether this browser has every draft of this page. */
export function keepDrafts(): boolean {
  const written = Object.entries(drafts).filter(([, text]) => text.trim());
  if (!written.length) return true;
  // At once, and looked for: it isn't kept while it isn't known whose it is, nor where storage is full or blocked.
  const has = (kept: Drafts, [stream, text]: [string, string]) => holds(textsOf(kept, stream), text);
  own.change<Drafts>(key(), (was) => written.reduce((all, one) => (has(all, one) ? all : redrafted(all, ...one)), was ?? {}), "now");
  try {
    return Object.keys(localStorage).some((k) => {
      if (!k.startsWith(KEPT + OWN) || !k.endsWith(` ${key()}`)) return false;
      const there = (JSON.parse(localStorage.getItem(k)!) as { value?: Drafts }).value;
      return written.every((one) => has(there ?? {}, one));
    });
  } catch {
    return false;
  }
}
