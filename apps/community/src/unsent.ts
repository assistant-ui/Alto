// What the person wrote in a community that its file doesn't have yet: messages on their way, the composers' drafts, words
// typed over a message, a new post. All of it is here, by the channel or thread it is in, so that nothing is left out where
// that is deleted (useSend), or the person removed (Out).
import { KEPT, OWN } from "alto-ui/kept-names";
import { ownKept } from "alto-ui/own-kept";
import type { Message } from "../shared/community";

/** What the person writes in the streams of this community, by stream, as this page has it. */
let drafts: Drafts = {};
type Drafts = Record<string, string>;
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
  drafts = own.kept<Drafts>(key()) ?? {};
  replies = own.kept<Replies>(replyKey()) ?? {};
}
export const draftOf = (stream: string) => drafts[stream] ?? "";
export const replyOf = (stream: string): Answered | undefined => (replies[stream]?.text === draftOf(stream) ? replies[stream] : undefined);
export function setDraft(stream: string, text: string, to: Answered | undefined) {
  drafts = put(key(), drafts, stream, text);
  if (!text) put(replyKey(), replies, stream);
  setReply(stream, to);
}
/** What the draft of a stream answers now. Without words it is this page's alone, as the files there are: another window's stays kept. */
export function setReply(stream: string, to?: Answered) {
  const text = draftOf(stream);
  const reply = to && { id: to.id, author: to.author, text };
  replies = text ? put<Replies[string]>(replyKey(), replies, stream, reply) : { ...replies, [stream]: reply };
}
function put<T>(at: string, all: Record<string, T>, stream: string, value?: T): Record<string, T> {
  const to = ({ [stream]: _, ...rest }: Record<string, T>): Record<string, T> => (value ? { ...rest, [stream]: value } : rest);
  // Another window's, in other streams, stay.
  own.change<Record<string, T>>(at, (was) => {
    const next = to(was ?? {});
    return Object.keys(next).length ? next : undefined;
  });
  return to(all);
}
/** A new post being written, by its forum, kept as the drafts are. `id`: what it is posted under; while the file has a post with that id, posting it again makes no second one. */
type Post = { title: string; tags: string[]; text: string; id: string };
const postKey = (forum: string) => `post:${file}:${forum}`;
export const postOf = (forum: string) => own.kept<Post>(postKey(forum));
export const keepPost = (forum: string, post?: Post) => own.keep(postKey(forum), post);
type Typed = "edit" | "post";
/** What is in a box of its own until it is saved: words typed over a message, and a new post's, which are their forum's. */
const typed: Record<Typed, Record<string, Words>> = { edit: {}, post: {} };
/** `told`: what of them the notice of a deletion had, so a save of just that has nothing to add when it is refused. */
export type Words = { text?: string; told?: string };
/** Everything the person wrote on this page that the file doesn't have, by the channel or thread it is in. */
export const unsent = {
  /** The messages on their way. */
  sending: [] as { stream: string; text: string }[],
  /** What such a box says now; nothing once it was saved or given up. */
  type(kind: Typed, stream: string, words?: Words) {
    if (words?.text) typed[kind][stream] = words;
    else delete typed[kind][stream];
  },
  /** Words typed over a message that were saved, or said. Those over another one there since stay. */
  edited(stream: string, words: Words) {
    if (typed.edit[stream] === words) delete typed.edit[stream];
  },
  /** The words in a stream that is gone, once: they go with it. */
  take(stream: string): string {
    const boxes = [typed.edit[stream], typed.post[stream]].filter((w) => !!w);
    for (const w of boxes) w.told = w.text;
    const words = [...unsent.sending.filter((m) => m.stream === stream).map((m) => m.text), draftOf(stream), ...boxes.map((w) => w.text ?? "")];
    unsent.sending = unsent.sending.filter((m) => m.stream !== stream);
    setDraft(stream, "", undefined);
    unsent.type("edit", stream);
    unsent.type("post", stream);
    if (postOf(stream)) keepPost(stream);
    return words.filter((t) => t.trim()).join("\n");
  },
  /** All of it, for somebody who was removed. */
  all: (): string[] => [...unsent.sending.map((m) => m.text), ...Object.values(drafts), ...[...Object.values(typed.edit), ...Object.values(typed.post)].map((w) => w.text ?? "")].filter((t) => t.trim()),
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
  own.change<Drafts>(key(), (was) => joined(was ?? {}, drafts), "now");
  try {
    return Object.keys(localStorage).some((k) => {
      if (!k.startsWith(KEPT + OWN) || !k.endsWith(` ${key()}`)) return false;
      const there = (JSON.parse(localStorage.getItem(k)!) as { value?: Drafts }).value;
      return written.every(([stream, text]) => there?.[stream]?.includes(text));
    });
  } catch {
    return false;
  }
}
