import { markOf } from "alto-ui/as-seen";
import { commentFrom, lay, type CommentEdit } from "alto-ui/lay";
import type { StatewireHost } from "statewire/host";
import { LIMITS, sameWords, STREAM_SIZE, type Channel, type Mention, type Message, type Pin, type PostWords, type Saw, type Thread } from "../../shared/community";
import { EVERYONE, EVERYONE_NAME, mentionsIn } from "../../shared/mentions";
import type { Commands, CommunityDeps } from "./host";
import { checkId, reject, tagsOf, text, wait } from "./validate";

/** One emoji, whole: a flag, a family or a skin tone is one too. */
export const EMOJI = new RegExp("^\\p{RGI_Emoji}$", "v");

type MessageCommands = Pick<Commands, "history" | "message" | "send" | "discard" | "edit" | "delete" | "threadNew" | "postNew" | "threadEdit" | "react" | "pin" | "pinned">;

export function messageCommands({
  file,
  state,
  isAdmin,
  admin,
  within,
  writer,
  note,
  unchanged,
  unchangedParts,
  isLate,
  channelOf,
  threadOf,
  streamOf,
  remount,
  unmount,
  mark,
  unreadAgain,
  unreadGone,
  live,
  freshStream,
  relast,
  orderOf,
}: CommunityDeps): MessageCommands {
  /** Refuses someone who may not write in `c`, whoever's turn it is. */
  const mayPost = (ctx: StatewireHost.Ctx, c: Channel) => {
    if (c.adminsOnly && !isAdmin(ctx)) reject(`Only the owner and admins post in #${c.name}.`, "admins-only");
  };
  /** Refuses a new message in `c` by `user` who may not write there, or not yet. */
  const poster = (ctx: StatewireHost.Ctx, c: Channel, user: string) => {
    mayPost(ctx, c);
    if (!c.slow || isAdmin(ctx)) return;
    const left = Math.ceil((file.store.slowSend(user, c.id) + c.slow * 1000 - Date.now()) / 1000);
    if (left > 0) reject(`#${c.name} is in slow mode. You can write again in ${wait(left)}.`, "slow");
  };
  /** `user` wrote in `c`: slow mode counts from now. */
  const posted = (ctx: StatewireHost.Ctx, c: Channel, user: string) => {
    if (c.slow && !isAdmin(ctx)) file.store.setSlowSend(user, c.id, Date.now());
  };
  /** The message `id`, there and not deleted. */
  const messageOfId = (id: unknown): Message => {
    const m = (typeof id === "string" && file.store.message(id)) || reject("No such message.", "not-found");
    if (m.deleted) reject("This message was deleted.", "deleted");
    return m;
  };
  /** A message's words; one with files needs none. */
  const words = (text: unknown, files: boolean): string => {
    if (typeof text !== "string" || (!text.trim() && !files)) reject("Write something first.", "empty");
    if ([...(text as string)].length > LIMITS.chars) reject(`A message is at most ${LIMITS.chars.toLocaleString("en")} characters.`, "too-long");
    return (text as string).trim();
  };
  /** The uploads a new message takes, checked: the sender's own, whole, and on no message yet. */
  const uploads = (ids: unknown, user: string): string[] => {
    if (ids == null) return [];
    if (!Array.isArray(ids) || new Set(ids).size !== ids.length) reject("files is a list of uploaded files' ids, each once.", "bad-files");
    const list = ids as unknown[];
    if (list.length > LIMITS.files) reject(`A message takes at most ${LIMITS.files} files.`, "too-many");
    for (const id of list) {
      const f = typeof id === "string" ? file.store.file(id) : undefined;
      if (!f?.done || f.dropped || f.message !== null || f.author !== user) reject("A file on this message isn't here any more. Attach it again.", "no-file");
    }
    return list as string[];
  };
  /** Message `m` changed or went: its stream's document, those of threads that show it at their top, and pages that have it from further back. */
  const changed = (m: Message) => {
    remount(m.thread ?? m.channel);
    for (const id of file.store.threadsShowing(m.id)) remount(id);
    // After the documents: a page that hears of it has them as they are now.
    state.touched = [...state.touched.slice(-19), { id: m.id, stream: m.thread ?? m.channel, v: (state.touched.at(-1)?.v ?? 0) + 1 }];
  };
  /** A thread's count and newest message, after one came or went. */
  const recount = (id: string) => {
    const t = threadOf(id);
    const [now] = file.store.threads(id);
    t.count = now!.count;
    if (now!.last) t.last = now!.last;
    else delete t.last;
  };
  /** Who `raw` mentions, written by the caller: people on the file, its agents, and everyone for an admin; `had` stay while they are written. */
  const mentioned = (ctx: StatewireHost.Ctx, raw: string, had: Mention[] = []): Mention[] =>
    mentionsIn(raw, [...(isAdmin(ctx) ? [{ id: EVERYONE, name: EVERYONE_NAME }] : []), ...state.members.filter((m) => m.role).map((m) => ({ id: m.id, name: m.name ?? m.id })), ...live().map((a) => ({ id: a.id, name: a.name })), ...had.map((m) => ({ id: m.id, name: m.as }))]);
  /**
   * Message `id` by `author` mentions these, and no one else: each who hasn't read past it has it to read. A page says so
   * once for a message, however often its words change.
   */
  const tell = (mentions: Mention[], id: string, author: string, stream: string, n: number) => {
    const all = mentions.some((m) => m.id === EVERYONE);
    const named = new Set(state.members.filter((m) => m.role && m.id !== author && (all || mentions.some((x) => x.id === m.id))).map((m) => m.id));
    const had = Object.keys(state.mentions).filter((user) => state.mentions[user]!.some((m) => m.id === id));
    for (const user of had.filter((u) => !named.has(u))) {
      file.store.dropUnread(user, id);
      unreadAgain(user);
    }
    for (const user of named) {
      if (had.includes(user) || (state.reads[user]?.[stream] ?? 0) >= n) continue;
      file.store.addUnread(user, id);
      unreadAgain(user);
    }
  };
  /**
   * What a person wrote (message `id`, or a new post's first) or changed reaches the agents that hear it, each through an
   * event of its own: one whose name is new in it, and as it is `fresh`, one that hears everything in the channel. A
   * mention of everyone is people's.
   */
  const hear = (mentions: Mention[], id: string, channel: string, thread: string | undefined, fresh?: "message" | "post") => {
    for (const a of live()) {
      const named = mentions.some((m) => m.id === a.id);
      const had = file.store.isNamed(a.id, id);
      if (named !== had) file.store.setNamed(a.id, id, named);
      if (!(named && !had) && !(fresh && a.mode === "all" && a.channels.includes(channel))) continue;
      const place = { session: state.sessions[a.by]![a.id]!, channel, at: Date.now(), mentionsYou: named };
      if (fresh === "post") file.events.emit("post", { ...place, thread: id });
      else file.events.emit("message", { ...place, ...(thread === undefined ? {} : { thread }), id });
    }
  };
  const roomForThread = () => {
    if (state.threads.length >= LIMITS.threads) reject(`A community has at most ${LIMITS.threads.toLocaleString("en")} threads and posts. Delete old posts first.`, "full");
  };
  /** Gives a message other words, for its author. */
  const reword = (ctx: StatewireHost.Ctx, m: Message, raw: string, saw?: Saw) => {
    const kept = words(raw, !!m.files);
    if (kept === m.text) return;
    const mentions = mentioned(ctx, kept, m.mentions);
    if (saw && file.store.editedSince(m.id, saw)) reject("This message was changed somewhere else since, so it stays.", "changed");
    const from = state.threads.find((t) => t.root === m.id);
    if (from) file.store.checkTitle(from);
    file.store.edit(m.id, kept, mentions, Date.now(), typeof saw?.page === "string" ? saw.page : "");
    state.v = file.store.v;
    tell(mentions, m.id, m.author, m.thread ?? m.channel, m.n);
    if (m.authorKind === "person") hear(mentions, m.id, m.channel, m.thread);
    changed(m);
  };

  const handlers: MessageCommands & ThisType<StatewireHost.Ctx> = {
    history(stream: string, before: string, limit = STREAM_SIZE) {
      const s = streamOf(stream);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > STREAM_SIZE) reject(`limit is 1 to ${STREAM_SIZE}.`, "bad-limit");
      return file.store.stream(s.channel, s.thread, orderOf(before, s.id, "before"), limit);
    },
    /** One message as it is now, or null once it is gone: for a page showing one from further back (`touched`). */
    message(id: string) {
      return (typeof id === "string" && file.store.message(id)) || null;
    },
    send(channel: string, id: string, raw: string, replyTo?: string | null, files?: string[], inThread?: string) {
      const me = writer(this, "write");
      const c = channelOf(channel);
      const thread = inThread == null ? undefined : threadOf(inThread);
      if (thread && thread.channel !== c.id) reject(`That thread isn't in #${c.name}.`, "not-found");
      within(this.caller, c.id, thread?.id);
      const stream = thread?.id ?? c.id;
      checkId(id, "message");
      const had = file.store.message(id);
      if (had) {
        // Sent again after a lost answer, unless it says something else. Once edited or deleted, its first words are gone and can't tell.
        const again = (had.thread ?? had.channel) === stream && had.author === me.id && had.replyTo === (replyTo ?? undefined) && (had.editedAt || had.deleted || had.text === words(raw, !!had.files));
        return again ? { id } : reject("That id is another message's. Send a new one.", "taken");
      }
      if (c.forum && !thread) reject(`#${c.name} is a forum: it takes posts, and messages in them (thread).`, "forum");
      if (thread?.locked && !isAdmin(this)) reject(c.forum ? "This post is locked." : "This thread is locked.", "locked");
      const user = me.id;
      poster(this, c, user);
      const attached = uploads(files, user);
      const kept = words(raw, attached.length > 0);
      const answered = replyTo == null ? undefined : file.store.message(replyTo);
      if (replyTo != null && (!answered || (answered.thread ?? answered.channel) !== stream)) reject("replyTo names a message of the same channel or thread.", "bad-reply-to");
      const mentions = mentioned(this, kept);
      const n = file.store.addMessage({ id, channel: c.id, ...(thread ? { thread: thread.id } : {}), authorKind: me.kind, author: user, text: kept, at: Date.now(), files: attached, mentions, ...(replyTo != null ? { replyTo } : {}) });
      posted(this, c, user);
      if (thread) recount(thread.id);
      else c.last = { id, n, author: user };
      // What they wrote, they have read.
      if (me.kind === "person") mark(user, stream, id, n);
      tell(mentions, id, user, stream, n);
      if (me.kind === "person") hear(mentions, id, c.id, thread?.id, "message");
      remount(stream);
      return { id };
    },
    /** An upload the caller took off before sending it. */
    discard(id: string) {
      writer(this, "add files");
      if (typeof id === "string" && file.store.file(id)?.author === this.caller.auth) {
        file.store.dropFile(id);
        void file.files.sweep();
      }
      return {};
    },
    /** A page opened before January 2, 2027 sends the message's id, its words and what it saw. */
    edit(edit: CommentEdit | { id: string; text: string; rev: string } | string, page?: string, saw?: Saw) {
      const me = writer(this, "edit");
      const m = messageOfId(typeof edit === "string" ? edit : edit?.id);
      within(this.caller, m.channel, m.thread);
      if (m.authorKind !== me.kind || m.author !== me.id) reject("Only its author edits a message.", "forbidden");
      if (typeof edit === "string") {
        reword(this, m, page ?? "", saw);
        return { id: m.id };
      }
      const text = words(edit.text, !!m.files);
      if (text === m.text) return { id: m.id };
      if ("from" in edit) {
        const from = words(commentFrom(edit, m.text), !!m.files);
        reword(this, m, lay(from, text, m.text).text, { page: page ?? "" });
      } else {
        if (edit.rev !== markOf(m.text)) reject(edit.rev ? "This message has changed since you read it. Read the message again and give its rev." : "An edit needs the message's rev. Read the message again and give its rev.", "changed");
        reword(this, m, text);
      }
      return { id: m.id };
    },
    delete(id: string, saw?: Saw) {
      const me = writer(this, "delete messages");
      const m = typeof id === "string" ? file.store.message(id) : undefined;
      // One already gone answers as deleted: a retry after a lost answer isn't an error.
      if (!m) return { deleted: String(id) };
      within(this.caller, m.channel, m.thread);
      if (!isAdmin(this) && (m.authorKind !== me.kind || m.author !== me.id)) reject("Only its author, the owner and admins delete a message.", "forbidden");
      const from = state.threads.find((t) => t.root === id);
      const c = channelOf(m.channel);
      // A post goes whole with its first message, unless others answered and it isn't an admin who deletes it. A thread
      // nobody wrote in goes with the message it started from.
      const whole = from && (from.count === 0 || (c.forum && isAdmin(this)));
      if (m.deleted && !whole) return { deleted: id };
      // Unlike a channel people go on writing in, also when it comes at once: held back once, it comes without `at` and goes.
      if (whole && saw?.at !== undefined && file.store.wroteSince("thread_id", from.id, saw)) reject("Someone wrote there since, so it stays.", "changed");
      if (isLate(this, saw)) {
        if (whole && !from.count && !c.forum) unchanged(saw, `thread:${from.id}`, "Someone started a thread there since, so it stays.");
        if (file.store.editedSince(id, saw)) reject("That message was changed since, so it stays.", "changed");
      }
      if (whole) {
        file.store.removeThread(from.id);
        const gone = from.id;
        state.threads = state.threads.filter((t) => t.id !== gone);
        for (const marks of Object.values(state.reads)) delete marks[gone];
        unmount(gone);
      }
      if (from && !whole) file.store.checkTitle(from);
      file.store.delete(id);
      void file.files.sweep();
      state.pins = state.pins.filter((p) => p.message !== id);
      unreadGone();
      relast(c);
      if (whole && c.forum) return { deleted: id };
      if (m.thread) recount(m.thread);
      // A thread named by the message's first words doesn't keep them.
      const left = state.threads.find((t) => t.root === id);
      if (left?.suggested) {
        left.title = "Deleted message";
        delete left.suggested;
        file.store.setThread(left);
      }
      changed(m);
      return { deleted: id };
    },
    /** `title`: null for the suggested one, the message's first words. */
    threadNew(id: string, message: string, title: string | null, saw?: Saw) {
      const me = writer(this, "start threads");
      const m = messageOfId(message);
      const c = channelOf(m.channel);
      within(this.caller, m.channel, m.thread);
      mayPost(this, c);
      // Two people start one from the same message: it is the same thread.
      const had = state.threads.find((t) => t.root === m.id);
      if (had) return { id: had.id };
      if (m.thread || m.authorKind === "system") reject("A thread starts from a message in a channel.", "bad-root");
      // Outside its channels an agent reaches only a thread whose first message mentions it.
      if (me.kind === "agent" && !state.agents.some((a) => a.id === me.id && a.channels.includes(c.id)) && !file.store.isNamed(me.id, m.id)) reject("Outside your channels, start a thread only from a message that mentions you.", "out-of-reach");
      freshStream(checkId(id, "thread"));
      roomForThread();
      const user = me.id;
      const suggested = file.store.titleFor(m);
      const named = text(title ?? suggested, LIMITS.title, "A thread's title", true);
      const t: Thread = { id, channel: c.id, root: m.id, title: named, ...(suggested.startsWith(named) ? { suggested: true as const } : {}), by: user, at: Date.now(), count: 0, locked: false, solved: false, tags: [] };
      file.store.addThread(t);
      state.threads.push(t);
      note(saw, `thread:${id}:title`);
      if (me.kind === "person") mark(user, id, m.id, m.n);
      return { id };
    },
    /**
     * `sent`: what was sent under this id before, as its answer may have been lost. Where the post is there it says one of
     * those, and is changed to what comes now. Otherwise somebody changed it since: refused, as nobody has these words then.
     */
    postNew(id: string, channel: string, title: string, tags: string[], raw: string, saw?: Saw, sent?: PostWords[]) {
      const user = writer(this, "post").id;
      const c = channelOf(channel);
      checkId(id, "post");
      const had = state.threads.find((t) => t.id === id);
      if (had && had.channel === c.id && had.root === id && had.by === user) {
        const m = messageOfId(id);
        const [now, wanted] = [{ title: had.title, tags: had.tags, text: m.text }, { title, tags, text: raw }];
        const before = (words: PostWords) => !!sent?.some((s) => sameWords(s, words));
        // Here already, also where somebody else gave it another title or other tags since.
        if (sameWords(now, wanted) || (!before(now) && before(wanted) && now.text === raw.trim())) return { id };
        // A page from before Dec 30, 2026 doesn't say what it sent: it may change what no other page did.
        const theirs = sent ? !before(now) : !!saw && (file.store.changedSince(`thread:${id}`, { v: 0, page: saw.page }) || file.store.editedSince(id, { v: 0, page: saw.page }));
        if (theirs) reject("Someone changed this post since, so it stays as it is.", "changed");
        const next = { title: text(title, LIMITS.title, "A post's title", true), tags: tagsOf(tags, c.tags) };
        reword(this, m, raw, saw);
        Object.assign(had, next);
        file.store.setThread(had);
        return { id };
      }
      if (!c.forum) reject(`#${c.name} takes messages, not posts.`, "not-forum");
      freshStream(id);
      if (file.store.message(id)) reject("That id is taken. Send a new one.", "taken");
      roomForThread();
      poster(this, c, user);
      const t: Thread = { id, channel: c.id, root: id, title: text(title, LIMITS.title, "A post's title", true), by: user, at: Date.now(), count: 0, locked: false, solved: false, tags: tagsOf(tags, c.tags) };
      const kept = words(raw, false);
      const mentions = mentioned(this, kept);
      const n = file.store.addMessage({ id, channel: c.id, thread: id, authorKind: "person", author: user, text: kept, at: t.at, mentions });
      file.store.addThread(t);
      posted(this, c, user);
      state.threads.push({ ...t, last: { id, n, at: t.at, author: user } });
      note(saw, `thread:${id}:title`);
      c.last = { id, n, author: user };
      mark(user, c.id, id, n);
      mark(user, id, id, n);
      tell(mentions, id, user, id, n);
      hear(mentions, id, c.id, id, "post");
      return { id };
    },
    threadEdit(id: string, changes: { title?: string; tags?: string[]; locked?: boolean; solved?: boolean }, saw?: Saw) {
      const me = writer(this, "change threads");
      const t = threadOf(id);
      const c = channelOf(t.channel);
      within(this.caller, t.channel, t.id);
      // An agent makes no posts: it solves one (post.solve) whose author asks it to.
      if (me.kind === "agent" && !file.store.isAskedIn(me.id, t.id, t.by)) reject("Only when the post's author asks you to, in a message there that mentions you.", "forbidden");
      if (me.kind === "person" && !isAdmin(this) && t.by !== me.id) reject("Only who started it, the owner and admins change it.", "forbidden");
      if (changes?.locked !== undefined) admin(this, "lock and unlock");
      const next = { title: t.title, tags: [...t.tags], locked: t.locked, solved: t.solved };
      if (changes?.title !== undefined) next.title = text(changes.title, LIMITS.title, "A title", true);
      if ((changes?.tags !== undefined || changes?.solved !== undefined) && !c.forum) reject("Only a forum's posts have tags and are solved.", "not-forum");
      if (changes?.tags !== undefined) next.tags = tagsOf(changes.tags, c.tags);
      if (changes?.locked !== undefined) next.locked = changes.locked === true;
      if (changes?.solved !== undefined) next.solved = changes.solved === true;
      const parts = (["title", "tags", "locked", "solved"] as const).filter((part) => JSON.stringify(next[part]) !== JSON.stringify(t[part]));
      unchangedParts(saw, `thread:${t.id}`, parts, { title: "title", tags: "tags", locked: "lock", solved: "solved mark" }, (part) => (part === "title" ? `Someone renamed it since, so it stays “${t.title}”.` : "Someone changed that since, so it stays."));
      // Cut shorter, they are the message's first words still; any other title is the person's own.
      file.store.checkTitle(t);
      if (!t.title.startsWith(next.title)) delete t.suggested;
      Object.assign(t, next);
      file.store.setThread(t);
      return { id: t.id };
    },
    react(id: string, raw: string, on: boolean) {
      const me = writer(this, "react");
      const m = messageOfId(id);
      within(this.caller, m.channel, m.thread);
      if (m.authorKind === "system") reject("Lines about who came and went take no reactions.", "system");
      // Typed without the mark that makes it a picture ("❤"), an emoji is still that emoji.
      const emoji = [raw, `${raw}\uFE0F`].find((e) => typeof raw === "string" && EMOJI.test(e)) ?? reject("A reaction is one emoji.", "bad-emoji");
      const has = m.reactions ?? [];
      if (on !== false && !has.some((r) => r.emoji === emoji) && has.length >= LIMITS.reactions) reject(`A message takes at most ${LIMITS.reactions} different emoji.`, "full");
      file.store.react(m.id, emoji, me.id, on !== false, Date.now());
      changed(m);
      return { id: m.id };
    },
    pin(id: string, on: boolean, saw?: Saw) {
      admin(this, "pin messages");
      const m = messageOfId(id);
      if (m.authorKind === "system") reject("Lines about who came and went can't be pinned.", "system");
      if (m.thread) reject("A channel pins its own messages, not a thread's.", "in-thread");
      if (state.pins.some((p) => p.message === m.id) === (on !== false)) return { id: m.id };
      unchanged(saw, `pin:${m.id}`, on === false ? "Someone pinned it again since, so it stays pinned." : "Someone unpinned it since, so it stays unpinned.");
      if (on === false) {
        note(saw, `pin:${m.id}`);
        file.store.unpin(m.id);
        state.pins = state.pins.filter((p) => p.message !== m.id);
        return { id: m.id };
      }
      if (state.pins.filter((p) => p.channel === m.channel).length >= LIMITS.pins) reject(`A channel has at most ${LIMITS.pins} pinned messages. Unpin one first.`, "full");
      const p: Pin = { channel: m.channel, message: m.id, by: String(this.caller.auth), at: Date.now() };
      file.store.pin(p);
      state.pins.push(p);
      note(saw, `pin:${m.id}`);
      return { id: m.id };
    },
    /** A channel's pinned messages, the newest pin first, for the bar's list. */
    pinned(channel: string) {
      return file.store.pinned(channelOf(channel).id);
    },
  };
  return handlers;
}
