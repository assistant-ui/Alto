import { markOf } from "alto-ui/as-seen";
import { useEffect } from "react";
import { tool, toolResult, useMcpServer } from "statewire/mcp";
import { unstable_useMcpEvent } from "@alto-os/sdk/statewire/mcp";
import { sessionOf, type McpCommands } from "../../../shared/mcp";
import { AGENT_RULES, happened, inOrder, LIMITS, STREAM_SIZE, type Message, type Thread } from "../../shared/community";
import { copyOf } from "./copy";
import type { Commands, CommunityDeps } from "./host";
import { reject } from "./validate";

/** The largest community the export tool answers whole: it is in memory a few times over on its way out. */
const TOOL_CHARS = 2 * 1024 * 1024;

/** How many unanswered messages channels names to an agent. */
const UNANSWERED = 20;

/** Base64 of `bytes`, in chunks: one call takes only so many arguments. */
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Where an event's message is, as every one names it. `session`: whose event it is, so the filter can tell. */
const PLACE = {
  session: { type: "string", description: "Your session's id." },
  channel: { type: "string", description: "The channel's id." },
  at: { type: "integer", description: "When it was written (ms)." },
  mentionsYou: { type: "boolean" },
} as const;

export function useCommunityMcp({ file, state, reaches, agentOf, within, siblings, live, channelOf, threadOf, orderOf }: CommunityDeps, commands: McpCommands<Commands, "send" | "threadNew" | "threadEdit" | "edit" | "delete" | "react">) {
  const nameOf = (id: string) => state.agents.find((a) => a.id === id)?.name ?? state.members.find((m) => m.id === id)?.name ?? id;
  /** A message as an agent reads it: who wrote it by name, what it answers, the thread from it, and its reactions with how many of each. */
  const forAgent = (m: Message) => ({
    id: m.id,
    ...(!m.deleted && m.authorKind !== "system" && { rev: markOf(m.text) }),
    author: m.authorKind === "system" ? "Community" : nameOf(m.author),
    authorId: m.author,
    ...(m.authorKind === "agent" ? { agent: true } : {}),
    text: m.deleted ? "(deleted)" : m.authorKind === "system" ? `${nameOf(m.author)} ${happened(m.text)}.` : m.text,
    at: m.at,
    ...(m.editedAt ? { editedAt: m.editedAt } : {}),
    ...(m.replyTo ? { replyTo: m.replyTo } : {}),
    ...(m.reactions ? { reactions: Object.fromEntries(m.reactions.map((r) => [r.emoji, r.users.length])) } : {}),
    ...(m.files ? { files: m.files } : {}),
    ...state.threads.filter((t) => t.root === m.id && !m.thread).map((t) => ({ thread: { id: t.id, title: t.title, replies: t.count } }))[0],
  });
  /** A forum's post as an agent reads it, without its messages (read with thread has them). */
  const postForAgent = (t: Thread) => ({ thread: t.id, title: t.title, author: nameOf(t.by), at: t.at, tags: [...t.tags], replies: t.count, lastAt: t.last?.at ?? t.at, solved: t.solved, locked: t.locked });

  /** Whether a subscriber is the live agent session an event is for. A person hears none: they are for agents. */
  const isFor = (session: string, who: { caller: unknown; claims: unknown }) => sessionOf(who) === session && file.store.agentIn(session, String(who.caller)) !== undefined;
  /** As isFor, for a message that is still there and that the agent still reaches. */
  const hears = (session: string, id: string, who: { caller: unknown; claims: unknown }) => {
    if (!isFor(session, who)) return false;
    const a = state.agents.find((x) => x.id === file.store.agentIn(session, String(who.caller)));
    const m = file.store.message(id);
    return !!a && !!m && !m.deleted && reaches(a, m.channel, m.thread);
  };
  const message = unstable_useMcpEvent({
    onOpen: true,
    description: "Someone wrote where you hear it, or mentioned you. Its words aren't here: read { channel, thread, upTo: id, limit: 10 } has them and what came before. Answer with send, with the same channel and thread, and replyTo: id.",
    payload: { type: "object", properties: { ...PLACE, thread: { type: "string", description: "The thread's or post's id, for one in a thread." }, id: { type: "string", description: "The message's id." } }, required: ["session", "channel", "id", "at", "mentionsYou"] },
    filter: (_, { session, id }, who) => hears(session, id, who),
  });
  const post = unstable_useMcpEvent({
    onOpen: true,
    description: "Someone made a post in a forum of yours, or one that mentions you. read { channel, thread } has it; answer with send { channel, thread, text }.",
    payload: { type: "object", properties: { ...PLACE, thread: { type: "string", description: "The post's id." } }, required: ["session", "channel", "thread", "at", "mentionsYou"] },
    // A post's first message has the post's id.
    filter: (_, { session, thread }, who) => hears(session, thread, who),
  });
  const bound = unstable_useMcpEvent({
    onOpen: true,
    description: "You are an agent in this community now, or your channels changed: your name here, your channels, whether you hear only what mentions you or all that people write in them (hears), and the rules you keep.",
    payload: { type: "object", properties: { session: PLACE.session, name: { type: "string" }, channels: { type: "array", items: { type: "object", properties: { id: { type: "string" }, name: { type: "string" } }, required: ["id", "name"] } }, hears: { type: "string", enum: ["mentions", "all"] }, rules: { type: "string" }, at: { type: "integer" } }, required: ["session", "name", "channels", "hears", "rules", "at"] },
    filter: (_, { session }, who) => isFor(session, who),
  });
  const [emitMessage, emitPost, emitBound] = [message.emit, post.emit, bound.emit];
  useEffect(() => file.events.attach({ message: emitMessage, post: emitPost, bound: emitBound }), [file, emitMessage, emitPost, emitBound]);

  const mcp = useMcpServer({
    name: "community",
    instructions:
      "A community, like a Discord server, in one file: channels of messages and the people in it. channels lists the channels, members the people, read a channel's or a thread's messages, or a forum's posts, file a file on one; send writes in a channel, a thread or a post, thread starts one from a message, edit and delete change your own messages, react puts an emoji on anyone's, and export answers the whole community as one document. Messages are Markdown; an @ and a member's whole name mentions them. An agent session is added by the community's owner or an admin, and then is a member of its own, with its own name: it reads and writes in its channels and where someone mentions it, and hears of that through the message and post events. " + AGENT_RULES,
    tools: {
      channels: tool({
        description: `The community's channels, in the sidebar's order: each one's id, name, kind (text, or forum: it holds posts), a forum's tags, topic, category, whether only admins post in it, and slowMode: the seconds one person waits between messages (0: none). An agent gets its own channels, and with mentionedIn those where someone mentions it: the channel's id, or the threads', which are all it reaches there; and you: its name here, what it hears, the messages that mention it and that it wrote nothing after (unanswered, the newest ${UNANSWERED}: more says whether older ones are left out, which read has), and the rules it keeps.`,
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: (_, { caller }) => {
          const a = agentOf(caller);
          const named = a ? file.store.named(a.id) : [];
          const asked = a ? file.store.unanswered(a.id, UNANSWERED + 1) : [];
          return {
            community: state.community.name,
            ...(a ? { you: { name: a.name, hears: a.mode, unanswered: asked.slice(0, UNANSWERED), more: asked.length > UNANSWERED, rules: AGENT_RULES } } : {}),
            channels: [null, ...inOrder(state.categories).map((c) => c.id)].flatMap((cat) =>
              siblings(cat).filter((c) => !a || a.channels.includes(c.id) || named.some((n) => n.channel === c.id)).map((c) => ({ id: c.id, name: c.name, kind: c.forum ? "forum" : "text", ...(c.forum ? { tags: [...c.tags] } : {}), topic: c.topic, category: cat === null ? null : (state.categories.find((x) => x.id === cat)?.name ?? null), adminsOnly: c.adminsOnly, slowMode: c.slow, ...(a && !a.channels.includes(c.id) ? { mentionedIn: named.filter((n) => n.channel === c.id).map((n) => n.thread ?? c.id) } : {}) })),
            ),
          };
        },
      }),
      members: tool({
        description: "Who is in the community: each one's id, name, role (owner, admin, member, guest, who only reads, or agent) and, for people, whether they have it open now (here).",
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: (_, { caller }) => {
          agentOf(caller);
          return {
            members: [
              ...state.members.filter((m) => m.role).map((m) => ({ id: m.id, name: m.name ?? m.id, role: m.role === "owner" ? "owner" : m.role === "viewer" ? "guest" : m.admin ? "admin" : "member", here: state.here.includes(m.id) })),
              ...live().map((a) => ({ id: a.id, name: a.name, role: "agent" })),
            ],
          };
        },
      }),
      read: tool({
        description: `A channel's messages, or with thread (a thread's or post's id) that one's, oldest first: the newest ${STREAM_SIZE}, or with before (a message's id) the ones before it, or with upTo that one and the ones before it, at most limit. more says whether older ones are kept. channel is its id or its name. Each has its rev, which edit takes. A message's files are listed with their id, name, type and size; file reads one. A forum answers its posts instead, the most recently active first (at most limit), each with its thread's id.`,
        parameters: { type: "object", properties: { channel: { type: "string" }, thread: { type: "string" }, before: { type: "string" }, upTo: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: STREAM_SIZE } }, required: ["channel"] },
        annotations: { readOnlyHint: true },
        execute: ({ channel, thread, before, upTo, limit }, { caller }) => {
          const { name, id, forum } = channelOf(channel);
          within(caller, id, thread);
          const max = limit ?? STREAM_SIZE;
          // With whatever an agent reads: a session that joined while running may have missed `bound`, sent as its events start.
          const rules = agentOf(caller) && { rules: AGENT_RULES };
          if (thread === undefined && forum) {
            const posts = state.threads.filter((t) => t.channel === id).map(postForAgent).sort((a, b) => b.lastAt - a.lastAt);
            return { channel: name, ...rules, posts: posts.slice(0, max), more: posts.length > max };
          }
          const t = thread === undefined ? undefined : threadOf(thread);
          if (t && t.channel !== id) reject(`That thread isn't in #${name}.`, "not-found");
          const end = before !== undefined ? orderOf(before, t?.id ?? id, "before") : upTo !== undefined ? orderOf(upTo, t?.id ?? id, "upTo") + 1 : undefined;
          const got = file.store.stream(id, t, end, max);
          return { channel: name, ...(t ? { thread, title: t.title } : {}), ...rules, messages: [...(got.root ? [got.root] : []), ...got.messages].map(forAgent), more: got.more };
        },
      }),
      file: tool({
        description: `A file on a message, by its id (read lists them), with its bytes. type says what a picture's bytes are; any other file is application/octet-stream, and its name is only what its member called it.`,
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: async ({ id }, { caller }) => {
          const got = (await file.files.read(id)) ?? reject("No such file on a message here.", "not-found");
          // Looked up after the read: the message may have gone meanwhile.
          const m = file.store.message(file.store.file(id)?.message ?? "") ?? reject("No such file on a message here.", "not-found");
          within(caller, m.channel, m.thread);
          const blob = base64(new Uint8Array(await new Response(got.blob.body).arrayBuffer()));
          return toolResult({ content: [{ type: "resource", resource: { uri: `community://files/${id}/${encodeURIComponent(got.file.name)}`, mimeType: got.file.type, blob } }] });
        },
      }),
      send: tool({
        description: `Writes a message in a channel (its id or name), or in a thread or post of it, in Markdown, up to ${LIMITS.chars.toLocaleString("en")} characters: { channel, thread?: the thread's or post's id (a forum needs one), text, replyTo?: the message it answers, id?: your own id for it, so a retry adds nothing }. Answers its id.`,
        parameters: { type: "object", properties: { channel: { type: "string" }, thread: { type: "string" }, text: { type: "string" }, replyTo: { type: "string" }, id: { type: "string" } }, required: ["channel", "text"], additionalProperties: false },
        execute: ({ channel, thread, text, replyTo, id }, { caller }) => commands.as(caller).send(channelOf(channel).id, id ?? crypto.randomUUID(), text, replyTo, undefined, thread),
      }),
      thread: tool({
        description: `Starts a thread from a channel's message: { message: its id, title: up to ${LIMITS.title} characters }. Answers the thread's id, for send and read; a message that has one already answers that one's.`,
        parameters: { type: "object", properties: { message: { type: "string" }, title: { type: "string" } }, required: ["message", "title"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ message, title }, { caller }) => commands.as(caller).threadNew(crypto.randomUUID(), message, title),
      }),
      "post.solve": tool({
        description: "Marks a forum's post solved: { thread: the post's id }. Only your own post, or as an agent one whose author asks you to, in a message there that mentions you.",
        parameters: { type: "object", properties: { thread: { type: "string" } }, required: ["thread"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ thread }, { caller }) => commands.as(caller).threadEdit(thread, { solved: true }),
      }),
      export: tool({
        description: `The whole community as one JSON document: its channels, threads, messages, pins and members, by id, and the names of the files on messages, not their bytes. Up to ${TOOL_CHARS >> 20} MB; a larger one is downloaded in Community (Download a copy). Not for agents.`,
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: async (_, { caller }) => {
          if (agentOf(caller)) reject("An agent takes no copy of the community. read has what is in your channels.", "forbidden");
          const people = await file.people();
          if (file.store.size() > TOOL_CHARS) reject(`This community is over ${TOOL_CHARS >> 20} MB, the most this tool answers. Its people can download it in Community.`, "too-big");
          return toolResult({ content: [{ type: "text", text: [...copyOf(file.store, people)].join("") }] });
        },
      }),
      edit: tool({
        description: "Gives one of your messages new words: { id, text, rev }. rev is the one read answers with the message, and it is needed: where the message has changed since, nothing is done, and you read it again and give its new rev.",
        parameters: { type: "object", properties: { id: { type: "string" }, text: { type: "string" }, rev: { type: "string", description: "The message's rev, from read." } }, required: ["id", "text"], additionalProperties: false },
        annotations: { idempotentHint: true },
        // Not in `required`: the command's refusal says where to get one.
        execute: ({ id, text, rev }, { caller }) => commands.as(caller).edit({ id, text, rev: rev ?? "" }),
      }),
      delete: tool({
        description: "Deletes one of your messages by its id. One a reply quotes shows as \"Message deleted\".",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"], additionalProperties: false },
        annotations: { destructiveHint: true, idempotentHint: true },
        execute: ({ id }, { caller }) => commands.as(caller).delete(id),
      }),
      react: tool({
        description: `Puts one emoji on a message, as you: { id: the message's, emoji }. on: false takes yours off again. A message takes at most ${LIMITS.reactions} different ones.`,
        parameters: { type: "object", properties: { id: { type: "string" }, emoji: { type: "string" }, on: { type: "boolean" } }, required: ["id", "emoji"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id, emoji, on }, { caller }) => commands.as(caller).react(id, emoji, on ?? true),
      }),
    },
    events: { message, post, bound },
    eventStore: file.events.store,
  });
  return mcp;
}
