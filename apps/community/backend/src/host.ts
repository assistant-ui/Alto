// Community's Statewire host: one community's channels, messages and members for its pages, their commands, and the
// MCP server agents use, all one instance, served by @alto-os/sdk/statewire's statewireFile (communityHost). Everything
// lives in the file's SQLite (Store); the state is what every page shows, read from there when the host is built and
// kept in step by each command.
//
//   State      community.ts State: the community, its categories and channels (each with its newest message), its
//              members (Alto's people, with the file's admin list), who is here now, pins, read markers, unread
//              mentions, its agents, and who was removed. A page receives only its own person's markers, mentions and
//              agent sessions, and only the owner's receives the removed: the host's read filter (`filter`) picks them
//              out for each attach.
//   Documents  [<channel or thread id>] (keyed, STREAM_PROTOCOL): a stream's newest STREAM_SIZE messages (community.ts
//              Stream). The page asks for the channel it shows, and the thread beside it, with view, which includes them
//              for that attach and drops the ones before; older ones come from history, which answers and keeps nothing.
//   Tools      channels {}                              anyone on the file: the channels, in the sidebar's order
//              members {}                               anyone: who is in the community, and their role
//              read { channel, thread?, before?, upTo?, limit? }  anyone: a channel's or a thread's messages, newest
//                                                       last; a forum's posts
//              file { id }                              anyone: a file on a message (its bytes)
//              send { channel, thread?, text, replyTo?, id? }  owner, editors: a message; answers its id
//              edit { id, text, rev }                   its author: new words for the message as read
//              delete { id }                            its author: their message goes ("Message deleted" if a
//                                                       reply quotes it)
//              react { id, emoji, on? }                 owner, editors: an emoji on a message, or off it again
//              thread { message, title }                owner, editors: a thread from a channel's message; answers its id
//              post.solve { thread }                    a post's author, or an agent they mention in it: marks it solved
//              export {}                                anyone but an agent: the whole community as one JSON document (copy.ts)
//   Events     message, post                            to each agent that hears it: where it is, never its words
//              bound                                    to an agent: its channels and rules, as it is added or changed
//
// Roles sit on Alto's: Alto's owner is the owner; an editor is a member, or an admin once the owner makes them one (the
// file's admin list); a viewer is a guest, who reads and writes nothing. The owner and admins make, change, order and
// delete channels and categories, post where only admins may, delete anyone's message, pin, lock threads, and remove
// people. A call through MCP is a member's at most, whoever's it is. Alto tells the file who joins and leaves
// (its LiveWorker's onAccess, handed over by Heard), which shows as a line in the welcome channel.
//
// Someone removed (kick) is refused from then on: the LiveWorker's doors answer them 403 (index.ts), and the pages they
// have open are ended here. Only the owner can take them off the file itself, so the owner's page does that when it
// next sees them in `removed`; until the owner lets them back in, being on the file again changes nothing.
//
// An agent is one agent session, added by the owner or an admin from their page (agentAdd). A call its session relays
// (Alto's caller().session) is the agent's, never its person's: it is recorded so, and reaches, for reads, writes and
// events alike, only the agent's channels, their threads, and where a person's message mentions it (`reaches`). A
// session that is no agent here, or no more, reaches nothing. Events name a message and leave out its words, which the
// agent reads: so none that was deleted or changed meanwhile gets to it. What agents write reaches no agent, so no two
// set each other off. An agent ends with its session (the LiveWorker's onSessionEnded), as it is removed, or once the
// person who added it can't write here any more.
//
// A message's files are uploaded first (files.ts), then named by the send that puts them on it.
//
// Ids come from whoever writes, so a command sent twice adds nothing. Hooks come from "react", which this package's
// build (apps/static-app.vite.ts) and scripts/app-stub.mjs read as tap's react-shim.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { afterBroadcast, getStateHost, readFilter, useOnConnect, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useEffect, useState } from "react";
import { sessionOf, type Heard } from "../../../shared/mcp";
import type { CommentEdit } from "alto-ui/lay";
import { channelName, siblings as inOrder, STREAM_PROTOCOL, STREAM_SIZE, type Agent, type Channel, type Message, type PostWords, type Rank, type Saw, type State, type Stream, type SystemLine, type Thread } from "../../shared/community";
import type { CopyPart } from "../../shared/copy-format";
import { adminCommands } from "./admin";
import { channelCommands } from "./channels";
import type { Files } from "./files";
import { useCommunityMcp } from "./mcp";
import { messageCommands } from "./messages";
import { Store, type AccessEvent, type Person } from "./store";
import { reject } from "./validate";
import { wholeCommands } from "../../../shared/whole-commands";

export type ChannelSettings = { topic?: string; adminsOnly?: boolean; slow?: number; tags?: string[] };
export type Commands = {
  me(): { id: string; now: number };
  view(stream: string, thread?: string): Record<string, never>;
  seen(stream: string, id: string): { n: number };
  history(stream: string, before: string, limit?: number): Stream;
  message(id: string): Message | null;
  send(channel: string, id: string, text: string, replyTo?: string | null, files?: string[], thread?: string): { id: string };
  discard(file: string): Record<string, never>;
  edit(edit: CommentEdit | { id: string; text: string; rev: string }, page?: string): { id: string };
  delete(id: string, saw?: Saw): { deleted: string };
  react(id: string, emoji: string, on: boolean): { id: string };
  pin(id: string, on: boolean, saw?: Saw): { id: string };
  pinned(channel: string): Message[];
  threadNew(id: string, message: string, title: string | null, saw?: Saw): { id: string };
  postNew(id: string, channel: string, title: string, tags: string[], text: string, saw?: Saw, sent?: PostWords[]): { id: string };
  threadEdit(id: string, changes: { title?: string; tags?: string[]; locked?: boolean; solved?: boolean }, saw?: Saw): { id: string };
  communityEdit(changes: { name?: string; about?: string }, saw?: Saw): Record<string, never>;
  channelNew(id: string, name: string, category: string | null, forum?: boolean, settings?: ChannelSettings, saw?: Saw): { id: string };
  channelEdit(id: string, changes: ChannelSettings & { name?: string }, saw?: Saw): { id: string };
  /** `after`, here and in categoryMove: the one it was put after, null for none; where that is still there, it says the place, not `index`. */
  channelMove(id: string, category: string | null, index: number, saw?: Saw & { after?: string | null }): { id: string };
  channelDelete(id: string, saw?: Saw): { deleted: string };
  categoryNew(id: string, name: string, saw?: Saw): { id: string };
  categoryRename(id: string, name: string, saw?: Saw): { id: string };
  categoryMove(id: string, index: number, saw?: Saw & { after?: string | null }): { id: string };
  categoryDelete(id: string, saw?: Saw): { deleted: string };
  importPart(copy: string, at: number, part: CopyPart): Record<string, never>;
  importDone(copy: string, parts: number): Record<string, never>;
  agentAdd(id: string, session: string, agent: { name: string; provider: string; channels: string[]; mode: Agent["mode"] }): { id: string };
  agentEdit(id: string, changes: { channels?: string[]; mode?: Agent["mode"] }, saw?: Saw): { id: string };
  agentRemove(id: string): { id: string };
  agentsGone(sessions: string[]): Record<string, never>;
  setAdmin(user: string, on: boolean, saw?: Saw): { user: string };
  kick(user: string, saw?: Saw): { user: string };
  unkick(user: string, saw?: Saw): { user: string };
};

/** The file as the host reads and writes it. Community (index.ts) gives it. */
export interface CommunityFile {
  store: Store;
  /** Who is or was on the file, as Alto has them now (env.alto.people()). */
  people: () => Promise<Person[]>;
  /** Alto's word that someone's access changed (Community's onAccess), which the host acts on. */
  access: Heard<AccessEvent>;
  /** Alto's word that an agent session that had the file open ended (Community's onSessionEnded): its id. */
  sessionEnds: Heard<string>;
  /** The file's events (@alto-os/sdk/statewire's fileEvents), which agents hear. */
  events: FileEvents;
  /** The bytes of the files on messages. */
  files: Files;
  /** Runs `fn` as one change to the file: all of it, or, if it throws, nothing. */
  atomic: <T>(fn: () => T) => T;
}

/** Shared host helpers and state passed into Community's command and MCP modules. */
export interface CommunityDeps {
  file: CommunityFile;
  state: State;
  mounted: Set<string>;
  open: Map<string, Map<string, StatewireHost.Attach | undefined>>;
  rankOf: (ctx: StatewireHost.Ctx) => Rank;
  isAdmin: (ctx: StatewireHost.Ctx) => boolean;
  admin: (ctx: StatewireHost.Ctx, what: string) => void;
  agentOf: (caller: StatewireHost.Caller) => Agent | undefined;
  reaches: (a: Agent, channel: string, thread?: string) => boolean;
  within: (caller: StatewireHost.Caller, channel: string, thread?: string) => void;
  writer: (ctx: StatewireHost.Ctx, what: string) => { id: string; kind: "person" | "agent" };
  note: (saw: Saw | undefined, ...what: string[]) => void;
  unchanged: (saw: Saw | undefined, what: string, why: string) => void;
  unchangedParts: <P extends string>(saw: Saw | undefined, what: string, parts: P[], names: Record<P, string>, one: (part: P) => string) => void;
  isLate: (ctx: StatewireHost.Ctx, saw: Saw | undefined) => saw is Saw;
  channelOf: (ref: unknown) => Channel;
  threadOf: (id: unknown) => Thread;
  streamOf: (ref: unknown) => { id: string; channel: string; thread?: Thread };
  remount: (id: string) => void;
  unmount: (id: string) => void;
  mark: (user: string, stream: string, id: string, n: number) => void;
  unreadAgain: (user: string) => void;
  unreadGone: () => void;
  live: () => Agent[];
  endAgent: (a: Agent, gone?: boolean) => void;
  freshStream: (id: string) => void;
  relast: (c: Channel) => void;
  siblings: (category: string | null) => Channel[];
  refresh: () => Promise<unknown>;
  line: (user: string, what: Exclude<SystemLine, "imported">, at: number) => void;
  orderOf: (id: unknown, stream: string, what: string) => number;
}

const CommunityHost = resource((file: CommunityFile) => {
  const [state, ctl] = useStatewireState<State>(() => file.store.pageState());
  /** The streams some attach has asked for: their documents stay mounted and follow every change. */
  const [mounted] = useState(() => new Set<string>());
  /** One read filter per person (and whether they own the file), kept: its identity is what their attaches share. */
  const [filters] = useState(() => new Map<string, StatewireHost.Filter>());
  /** The pages somebody is at, and who: each says so as it attaches. */
  const [at] = useState(() => new Map<StatewireHost.Attach, string>());
  /** Each person's open pages, by connection: what ends when they are removed. */
  const [open] = useState(() => new Map<string, Map<string, StatewireHost.Attach | undefined>>());

  const rankOf = (ctx: StatewireHost.Ctx): Rank => {
    const roles = (ctx.caller.claims as AltoClaims).roles;
    if (!canWrite(roles)) return "guest";
    // Through MCP, a member, whoever's call it is.
    if (ctx.caller.connection?.endpoint === "mcp") return "member";
    if (roles.includes("owner")) return "owner";
    return state.members.some((m) => m.id === ctx.caller.auth && m.admin) ? "admin" : "member";
  };
  const isAdmin = (ctx: StatewireHost.Ctx) => {
    const rank = rankOf(ctx);
    return rank === "owner" || rank === "admin";
  };
  const admin = (ctx: StatewireHost.Ctx, what: string) => {
    if (!isAdmin(ctx)) reject(`Only the owner and admins ${what}.`, "forbidden");
  };
  /** The agent a call is from, or none for a person's own. A session that is no agent here is refused, whoever's it is. */
  const agentOf = (caller: StatewireHost.Caller): Agent | undefined => {
    const session = sessionOf(caller);
    if (session === undefined) return undefined;
    const id = file.store.agentIn(session, String(caller.auth));
    return state.agents.find((a) => a.id === id) ?? reject("Your session is no agent in this community, or no more. The owner or an admin adds it there: Add an agent, in a channel's menu.", "not-added");
  };
  /** Whether an agent reaches a channel, or a thread of it: one of its own, or where a person's message mentions it. */
  const reaches = (a: Agent, channel: string, thread?: string) => a.channels.includes(channel) || file.store.named(a.id).some((n) => n.channel === channel && n.thread === (thread ?? null));
  /** Refuses an agent's call where it doesn't reach. */
  const within = (caller: StatewireHost.Caller, channel: string, thread?: string) => {
    const a = agentOf(caller);
    if (a && !reaches(a, channel, thread)) reject("You reach only your own channels and where someone mentions you. channels lists them.", "out-of-reach");
  };
  /** Who a call writes as, once they may: an agent as itself, never as its person. */
  const writer = (ctx: StatewireHost.Ctx, what: string): { id: string; kind: "person" | "agent" } => {
    if (!canWrite(ctx)) reject(`Guests read the community; only members ${what}.`, "forbidden");
    // Removed after the LiveWorker's door let this call in (index.ts).
    if (file.store.isRemoved(String(ctx.caller.auth))) reject("You were removed from this community.", "removed");
    const a = agentOf(ctx.caller);
    return a ? { id: a.id, kind: "agent" } : { id: String(ctx.caller.auth), kind: "person" };
  };
  /** `what` changed (Store.note), by the page that sent this. */
  const note = (saw: Saw | undefined, ...what: string[]) => {
    for (const w of what) file.store.note(w, typeof saw?.page === "string" ? saw.page : "");
    state.v = file.store.v;
  };
  /** Refuses a command that comes after somebody else changed `what`. A page from before Saw, and an agent, name nothing, and theirs goes. */
  const unchanged = (saw: Saw | undefined, what: string, why: string) => {
    if (saw && file.store.changedSince(what, saw)) reject(why, "changed");
  };
  /** As `unchanged`, for a change to several parts of `what`: it names every one somebody else changed, as the next try goes over all of them. `one`: the sentence for one alone. */
  const unchangedParts = <P extends string>(saw: Saw | undefined, what: string, parts: P[], names: Record<P, string>, one: (part: P) => string) => {
    const held = saw ? parts.filter((part) => file.store.changedSince(`${what}:${part}`, saw)) : [];
    if (held.length) reject(held.length === 1 ? one(held[0]!) : `Someone changed its ${new Intl.ListFormat("en").format(held.map((part) => names[part]))} since, so they stay.`, "changed");
    note(saw, ...parts.map((part) => `${what}:${part}`));
  };
  /** When each open page connected. */
  const [since] = useState(() => new Map<string, number>());
  /** How old a press may be before what others wrote meanwhile counts. */
  const LATE_MS = 10_000;
  /**
   * Whether a delete comes long after it was pressed: kept while the connection was gone, or slower than any line is. Only
   * then newer words hold it back; otherwise nobody could delete a channel that someone keeps writing in.
   */
  const isLate = (ctx: StatewireHost.Ctx, saw: Saw | undefined): saw is Saw =>
    typeof saw?.at === "number" && (Date.now() - saw.at > LATE_MS || saw.at < (since.get(ctx.caller.connection?.id ?? "") ?? 0));

  /** The channel `ref` names: its id, or its name with or without the #. */
  const channelOf = (ref: unknown): Channel => {
    const name = typeof ref === "string" ? channelName(ref.replace(/^#/, "")) : "";
    return state.channels.find((c) => c.id === ref) ?? state.channels.find((c) => channelName(c.name) === name) ?? reject("No such channel here. channels lists them.", "not-found");
  };
  const threadOf = (id: unknown): Thread => state.threads.find((t) => t.id === id) ?? reject("No such thread or post here.", "not-found");
  /** The stream `ref` names: a thread by its id, else a channel (a thread's own has it as `channel`). */
  const streamOf = (ref: unknown): { id: string; channel: string; thread?: Thread } => {
    const thread = state.threads.find((t) => t.id === ref);
    if (thread) return { id: thread.id, channel: thread.channel, thread };
    const c = channelOf(ref);
    return { id: c.id, channel: c.id };
  };

  /** Stream `id`'s document, read again from the file, for the attaches that include it. */
  const remount = (id: string) => {
    if (!mounted.has(id)) return;
    const { channel, thread } = streamOf(id);
    const host = getStateHost(state)!;
    const document = () => [...host.documents().values()].find((d) => d.key?.[0] === id);
    const mount = (stream: Stream) => host.mount(STREAM_PROTOCOL, stream, { key: [id] });
    const was = document()?.value as Stream | undefined;
    const now = file.store.stream(channel, thread, undefined, STREAM_SIZE);
    const [first, start] = [was?.messages[0]?.n, now.messages[0]?.n];
    if (!was || first === undefined || start === undefined || first === start || was.messages.at(-1)!.n < start) return mount(now);
    // As a message comes the oldest goes, and as one is deleted an older one comes back. In one change that gives every
    // message another place, and Statewire, which compares lists by place, sends them all to every page. So the start of
    // the list stays as it is for now, and moves once the change went out.
    mount({ ...now, more: was.more, messages: [...was.messages.filter((m) => m.n < start), ...now.messages.filter((m) => m.n >= first)] });
    const mine = document();
    afterBroadcast(() => mounted.has(id) && document() === mine && mount(now));
  };
  const unmount = (id: string) => {
    if (mounted.delete(id)) getStateHost(state)!.unmount(STREAM_PROTOCOL, [id]);
  };
  /** Their marker in a stream, moved on to message `n`. */
  const mark = (user: string, stream: string, id: string, n: number) => {
    file.store.setRead(user, stream, id, n);
    // Through the state each time: what `??=` answers is the plain object it set, whose changes no page would hear.
    state.reads[user] ??= {};
    state.reads[user]![stream] = Math.max(state.reads[user]![stream] ?? 0, n);
    if (!state.mentions[user]?.some((m) => m.stream === stream && m.n <= n)) return;
    file.store.readUnread(user, stream, n);
    unreadAgain(user);
  };
  /** Someone's unread mentions, read again from the file. */
  const unreadAgain = (user: string) => {
    const now = file.store.unread(user)[user];
    if (now) state.mentions[user] = now;
    else delete state.mentions[user];
  };
  /** After messages went: whoever had one of them unread. */
  const unreadGone = () => {
    const now = file.store.unread();
    for (const user of Object.keys(state.mentions)) if ((now[user]?.length ?? 0) !== state.mentions[user]!.length) unreadAgain(user);
  };
  /** The agents that are here now. */
  const live = () => state.agents.filter((a) => a.endedAt === undefined);
  /** An agent goes: refused from now on. `gone`: its session ended too, or has the community open no longer. */
  const endAgent = (a: Agent, gone = false) => {
    a.endedAt ??= Date.now();
    file.store.setAgent(a, gone);
    if (gone && state.sessions[a.by]) delete state.sessions[a.by]![a.id];
  };
  /** An id for a new thread: no channel's or thread's, since both name streams. */
  const freshStream = (id: string) => {
    if (state.channels.some((c) => c.id === id) || state.threads.some((t) => t.id === id)) reject("That id is taken. Send a new one.", "taken");
  };
  /** A channel's newest message, after one came or went. */
  const relast = (c: Channel) => {
    const next = file.store.lastOf({ ...c });
    if (next.last) c.last = next.last;
    else delete c.last;
  };
  const siblings = (category: string | null) => inOrder(state.channels, category);
  /** Who is or was on the file, as Alto has them now, with the file's word on each. */
  const refresh = (): Promise<unknown> =>
    file.people().then(
      (people) => commands.as(commands.self).people(people),
      () => {},
    );
  /** A line in the welcome channel: someone joined, left or was removed. */
  const line = (user: string, what: Exclude<SystemLine, "imported">, at: number) => {
    const c = state.channels.find((ch) => ch.id === state.community.welcome) ?? state.channels[0];
    const id = `${what}-${user.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 16)}-${at}`;
    // Alto may tell the file the same event twice.
    if (!c || file.store.message(id)) return;
    file.store.addMessage({ id, channel: c.id, authorKind: "system", author: user, text: what, at });
    relast(c);
    remount(c.id);
  };

  /** The n of message `id`, which `what` says is in stream `stream`. */
  const orderOf = (id: unknown, stream: string, what: string): number => {
    const m = typeof id === "string" ? file.store.message(id) : undefined;
    return m && (m.thread ?? m.channel) === stream ? m.n : reject(`${what} names a message of this channel or thread.`, "not-found");
  };

  const deps: CommunityDeps = { file, state, mounted, open, rankOf, isAdmin, admin, agentOf, reaches, within, writer, note, unchanged, unchangedParts, isLate, channelOf, threadOf, streamOf, remount, unmount, mark, unreadAgain, unreadGone, live, endAgent, freshStream, relast, siblings, refresh, line, orderOf };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    /** The caller's own id, which the page reads its markers and name by, and the file's clock (Saw's `at`). One the member list doesn't have yet is looked up. */
    me() {
      const id = String(this.caller.auth);
      if (!state.members.some((m) => m.id === id && m.role)) void refresh();
      return { id, now: Date.now() };
    },
    /** The caller's attach follows stream `stream`, and the thread beside it, from now on, and the ones before no longer. */
    view(stream: string, thread?: string) {
      const ids = [streamOf(stream).id, ...(thread == null ? [] : [threadOf(thread).id])];
      for (const id of ids)
        if (!mounted.has(id)) {
          mounted.add(id);
          remount(id);
        }
      for (const other of mounted) if (!ids.includes(other)) this.attach.exclude(STREAM_PROTOCOL, [other]);
      for (const id of ids) this.attach.include(STREAM_PROTOCOL, [id]);
      return {};
    },
    /** The caller has read stream `stream` up to message `id`: their marker moves there, never back. From a page they are at (contextChanged): one that is only a picture of the file reads nothing for them. */
    seen(stream: string, id: string) {
      if (!at.has(this.attach)) return reject("Only a page somebody is at has read something.", "not-here");
      const s = streamOf(stream);
      const m = typeof id === "string" ? file.store.message(id) : undefined;
      // A forum is read up to its newest post, whose first message is in the post; a thread with no reply yet, up to its root.
      const here = m && (m.thread ?? m.channel) === s.id;
      if (!m || !(here || m.id === s.thread?.root || (m.channel === s.id && m.id === m.thread))) return reject("No such message in this channel.", "not-found");
      const user = String(this.caller.auth);
      if ((state.reads[user]?.[s.id] ?? 0) < m.n) mark(user, s.id, m.id, m.n);
      return { n: state.reads[user]![s.id]! };
    },
    ...messageCommands(deps),
    ...channelCommands(deps),
    ...adminCommands(deps),
    /** A session ended, as Alto says (the host's own call). */
    sessionEnded(session: string) {
      if (this.caller !== commands.self) reject("Only the file itself hears that a session ended.", "forbidden");
      for (const a of state.agents.filter((x) => state.sessions[x.by]?.[x.id] === session)) endAgent(a, true);
      return {};
    },
    /** Whether someone has the community open (the host's own call, as their pages come and go). */
    presence(user: string, on: boolean) {
      if (this.caller !== commands.self) reject("Only the file itself says who is here.", "forbidden");
      const i = state.here.indexOf(user);
      if (on && i < 0) state.here.push(user);
      if (!on && i >= 0) state.here.splice(i, 1);
      return {};
    },
    /** Alto's people now (the host's own call, after it asked): the member list. */
    people(people: Person[]) {
      if (this.caller !== commands.self) reject("Only the file itself says who is on it.", "forbidden");
      const now = Date.now();
      for (const p of people) if (p.role) file.store.joined(p.id, now);
      state.members = file.store.members(people);
      state.removed = file.store.removed(people);
      // An agent stays only while who added it may write here; in a copy of the file (a fork) most are nobody's.
      for (const a of live()) if (!canWrite([state.members.find((m) => m.id === a.by)?.role ?? "viewer"])) endAgent(a);
      return {};
    },
    /** Someone's access changed (Alto's onAccess, the host's own call): a join or a leave shows in the welcome channel. */
    access(event: AccessEvent) {
      if (this.caller !== commands.self) reject("Only the file itself hears who joins and leaves.", "forbidden");
      const at = Date.now();
      // Nobody comes as an admin (a copy of the file keeps the old one's list), stays one once gone, or stays one as a
      // guest or the owner, so being made an editor again doesn't make them one.
      note(undefined, `person:${event.user}`);
      if (event.type !== "role" || event.role !== "editor") file.store.setAdmin(event.user, false, at);
      // Someone removed: that was said as it happened, and being on the file again doesn't let them in.
      if (file.store.isRemoved(event.user)) return {};
      if (event.type === "granted") line(event.user, "joined", event.at);
      if (event.type === "revoked" || event.type === "left") {
        line(event.user, "left", event.at);
        file.store.dropUnsent(event.user);
        file.store.forgetUnread(event.user);
        delete state.mentions[event.user];
        void file.files.sweep();
      }
      return {};
    },
  }, () => {
    for (const id of [...mounted]) if (state.channels.some((c) => c.id === id) || state.threads.some((t) => t.id === id)) remount(id);
      else unmount(id);
  }));

  // After each change of the state, whatever made it: the page offers to bring a copy in only while onlyNew takes one.
  useEffect(() => {
    const isNew = file.store.isNew();
    if (state.isNew !== isNew) state.isNew = isNew;
  });
  // Who is on the file, once the host is up; and again as Alto says someone came, went or changed role.
  useEffect(() => void refresh(), [file]);
  useEffect(
    () =>
      file.access.listen(async (event) => {
        await commands.as(commands.self).access(event);
        await refresh();
      }),
    [file, commands],
  );
  useEffect(() => file.sessionEnds.listen((session) => commands.as(commands.self).sessionEnded(session)), [file, commands]);

  // Who is here: everyone at a page, from their first to their last.
  const contextChanged = (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => {
    if (said.here !== true || at.has(attach)) return;
    const user = String(attach.caller.auth);
    at.set(attach, user);
    void commands.as(commands.self).presence(user, true);
  };
  const detached = (attach: StatewireHost.Attach) => {
    const user = at.get(attach);
    if (user === undefined) return;
    at.delete(attach);
    if (![...at.values()].includes(user)) void commands.as(commands.self).presence(user, false);
  };
  useOnConnect(({ id, caller, endpoint }) => {
    if (endpoint !== "statewire") return;
    const user = String(caller.auth);
    const pages = open.get(user) ?? new Map<string, StatewireHost.Attach | undefined>();
    open.set(user, pages.has(id) ? pages : pages.set(id, undefined));
    since.set(id, Date.now());
    return () => {
      since.delete(id);
      pages.delete(id);
      if (!pages.size) open.delete(user);
    };
  });

  /** Each person's attaches receive only their own read markers, unread mentions and agent sessions, and only the owner's who was removed. */
  const filter: StatewireHost.FilterDecider = (_protocol, key, attach) => {
    if (key !== null) return null;
    const user = String(attach.caller.auth);
    const { connection } = attach.caller;
    if (connection) open.set(user, (open.get(user) ?? new Map<string, StatewireHost.Attach | undefined>()).set(connection.id, attach));
    const owner = (attach.caller.claims as AltoClaims).roles.includes("owner");
    const which = `${owner ? "owner" : "other"}:${user}`;
    let f = filters.get(which);
    if (!f) filters.set(which, (f = readFilter([{ path: ["reads"], rule: () => ({ pick: [user] }) }, { path: ["mentions"], rule: () => ({ pick: [user] }) }, { path: ["sessions"], rule: () => ({ pick: [user] }) }, ...(owner ? [] : [{ path: ["removed"], rule: () => null }])])));
    return f;
  };

  const mcp = useCommunityMcp(deps, commands);
  return { state, commands, mcp, filter, contextChanged, detached };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at
 * /sw, and its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const communityHost = (file: CommunityFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => CommunityHost(file), env, sql);
