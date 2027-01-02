// Community's page: one community, as Discord draws one. Its channels in the sidebar by category, the open channel's
// messages (stream.tsx) or a forum's posts (forum.tsx) in the middle, and the open thread or post in the right panel, or
// the members (⌘I). The state and the commands are the file's Statewire host's (backend/src/host.ts), over
// cloudTransport: the main state is every page's (each receives only its own read markers), and the open channel's and
// thread's messages are their documents, which view asks for (history.ts). Invite is Alto's Share sheet. The owner and
// admins make, change, order and delete channels and categories, pin messages, lock threads, delete anyone's messages and
// remove people; the owner makes admins and lets the removed back in. The owner and admins add agents from a channel's
// menu (agents.tsx). Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md), in Stickies' and Welcome's words.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { copyText } from "alto-ui/clipboard";
import { errorText, refusedAs } from "alto-ui/error-text";
import { shownInside } from "alto-ui/here";
import { Toasts, Waiting, type Connection, type Toast } from "alto-ui/kit";
import { CopyButton } from "alto-ui/kit/copy-button";
import { Panels } from "alto-ui/kit/panels";
import { CommentSaves, type CommentEdit } from "alto-ui/lay";
import { useCanWrite } from "alto-ui/live";
import { useOnce } from "alto-ui/once";
import { useEffect, useRef, useState } from "react";
import { useStatewire, type StatewireClient } from "statewire";
import { cut } from "../../../packages/protocol/src/cut";
import { typedName } from "../../shared/typed-name";
import { notKept, useKeepUnsent } from "../../shared/use-keep-unsent";
import type { Commands } from "../backend/src/host";
import { inOrder, LIMITS, NEW_NAME, siblings, type Message, type State, type Thread } from "../shared/community";
import { useAgents } from "./agents";
import { Bar, ChannelStart, ThreadHead, ThreadPanel, ThreadStart } from "./bar";
import { downloadCopy, importCopy } from "./copy";
import { CommunityDialogs, type Deleting, type Editing } from "./dialogs";
import { useFileDrop } from "./files";
import { Stopped } from "./form";
import { ForumView } from "./forum";
import type { Documents } from "./history";
import { MemberList, rankOf } from "./members";
import { optimistic, setOptimisticSelf } from "./optimistic";
import { clock, drawn, now, saw, version } from "./saw";
import { ChannelList, CommunityMenu } from "./sidebar";
import { StreamView } from "./stream";
import { dropPost, openDrafts, postOf, unsent, wordsOf, type Answered } from "./unsent";
import { useMentions } from "./use-mentions";
import { useSend } from "./use-send";
import { openById, openFound, type Opened } from "../../shared/open-file";
import { showOpened } from "../../shared/show-app";

export type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<Awaited<ReturnType<Commands[K]>>> };

function LiveCommunity({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const kept = useKeepUnsent<Commands>(worker, ({ method, params }, answer) => {
    if (!answer) return (LOST[method] as (...params: unknown[]) => Lost)(...params);
    if (method === "postNew") dropSent(...(params as Parameters<Commands["postNew"]>));
    return undefined;
  });
  const { state, commands, invoke, connection, documents, outbox, setContext } = useStatewire<State | undefined, Commands>({ transport, optimistic, ...kept.keeps });
  // Somebody is at this page, and reads what it shows; not where it is only shown inside another (a card in Library).
  useEffect(() => void (shownInside() || setContext("default", { here: true })), [setContext]);
  const canEdit = useCanWrite(worker);
  const [me, setMe] = useState<string>();
  const live = connection.status === "connected";
  useEffect(() => {
    const asked = Date.now();
    if (live) void commands.me().then(({ id, now }) => (clock(now, asked), setOptimisticSelf(id), setMe(id)), () => {});
  }, [live, commands]);
  // Cut off, the page asks why: someone an admin removed is told so (the LiveWorker's door, index.ts), whatever they had open. Again after each Try again, as it may have happened since.
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!connection.degraded) return;
    let on = true;
    void worker.fetch("/removed").then(
      async (r) => {
        const why = r.status === 403 ? ((await r.json().catch(() => ({}))) as { error?: string }).error : undefined;
        if (on && (why === "removed" || why === "not-member")) setGone(true);
      },
      () => {},
    );
    return () => void (on = false);
  }, [connection.degraded, connection.status, worker]);
  if (gone) return <Out threads={state?.threads ?? []} />;
  if (!state) return <Waiting connection={connection} worker={worker} what="community" />;
  return <CommunityPage worker={worker} state={state} send={commands as unknown as Send} outbox={outbox} documents={documents} me={me} canEdit={canEdit} connection={connection} live={live} kept={kept} bringing={notKept<Commands>(invoke) as unknown as Send} />;
}

type Lost = Record<string, string | undefined> | undefined;
/** Words of the thing `id`, each part apart: two changes of one thing may each lose another. */
const parts = (id: string, words: Record<string, string | null | undefined> = {}): Lost => Object.fromEntries(Object.entries(words).map(([part, text]) => [`${id} ${part}`, text ?? undefined]));
/** Nothing is lost where this is refused: it changes nothing for anybody. */
const asks = (): Lost => undefined;
/** A change with no words of the person's in it. */
const wordless = (): Lost => ({});
/** The words of a change a page before this one made, and the file refused, by the command. */
const LOST: { [K in keyof Commands]: (...params: Parameters<Commands[K]>) => Lost } = {
  me: asks, view: asks, seen: asks, history: asks, message: asks, pinned: asks, discard: asks, agentsGone: asks,
  send: (_channel, id, text) => ({ [id]: text }),
  edit: ({ id, text }) => ({ [id]: text }),
  postNew: (id, _channel, title, tags, text) => ({ [id]: wordsOf({ title, tags, text }) }),
  threadNew: (id, _message, title) => parts(id, { title }),
  threadEdit: (id, { title }) => parts(id, { title }),
  communityEdit: ({ name, about }) => parts("community", { name, about }),
  channelNew: (id, name, _category, _forum, settings) => parts(id, { name, topic: settings?.topic }),
  channelEdit: (id, { name, topic }) => parts(id, { name, topic }),
  categoryNew: (id, name) => parts(id, { name }),
  categoryRename: (id, name) => parts(id, { name }),
  delete: wordless, react: wordless, pin: wordless, channelMove: wordless, channelDelete: wordless, categoryMove: wordless, categoryDelete: wordless,
  importPart: wordless, importDone: wordless, agentAdd: wordless, agentEdit: wordless, agentRemove: wordless, setAdmin: wordless, kick: wordless, unkick: wordless,
};

/** A post from a page before this one is in the file: New post still has its words, and would show them again once the post is deleted. */
function dropSent(...[id, forum, title, tags, text]: Parameters<Commands["postNew"]>) {
  if (postOf(forum)?.id === id) dropPost(forum, { id, title, tags, text });
}

/** The channel a page opens on: the last one this browser showed (a view setting), else the welcome channel. */
const LAST_KEY = "community:last-channel";
const lastShown = () => {
  try {
    return localStorage.getItem(LAST_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

/** How long after a community was made it still takes its file's name: its first open. */
const STARTS_MS = 60_000;

function CommunityPage({ worker, state, send, outbox, documents, me, canEdit, connection, live, kept, bringing }: { worker: LiveWorker; state: State; send: Send; outbox: StatewireClient.Outbox; documents?: Documents; me?: string; canEdit: boolean; connection: Connection; live: boolean; /** What came of the changes a page before this one made. */ kept: Pick<ReturnType<typeof useKeepUnsent>, "toasts" | "close">; /** For a copy's parts, which end with this page. */ bringing: Send }) {
  drawn(state);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [picked, setPicked] = useState(lastShown);
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<Deleting>();
  /** State's count as the open dialog showed what it changes: what somebody else changes after that isn't written over. */
  const base = useRef<{ of?: Editing; v?: number }>({});
  if (base.current.of !== editing) base.current = { of: editing, v: version() };
  /** The deletes the file held back: the next press doesn't ask about newer messages again. */
  const heldBack = useRef(new Set<string>()).current;
  /** The thread open in the right panel; a new object as it is opened again. */
  const [opened, setOpened] = useState<{ id: string; goTo?: { id: string } }>();
  /** A message to show in the open channel, as its view opens or in it. */
  const [goTo, setGoTo] = useState<{ id: string }>();

  const member = state.members.find((m) => m.id === me);
  const rank = me ? rankOf(member) : canEdit ? "member" : "guest";
  const isAdmin = rank === "owner" || rank === "admin";
  const categories = inOrder(state.categories);
  const inCategory = (id: string | null) => siblings(state.channels, id);
  const ordered = [null, ...categories.map((c) => c.id)].flatMap(inCategory);
  const channel = state.channels.find((c) => c.id === picked) ?? state.channels.find((c) => c.id === state.community.welcome) ?? ordered[0];
  const thread = opened && state.threads.find((t) => t.id === opened.id && t.channel === channel?.id);
  /** The open thread is out of sight: the window turned narrow, and its sheet doesn't come up by itself (ThreadPanel). */
  const [covered, setCovered] = useState(false);
  const inSight = covered ? undefined : thread;
  // Only the person's own are here (the host's read filter), before me has answered too.
  const marks = (me ? state.reads[me] : Object.values(state.reads)[0]) ?? {};

  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  /** As `run`, for the open dialog. Refused as somebody changed it since, it stays with what was typed, and saves over that the next time. */
  const save = (work: Promise<unknown>, from = base.current) =>
    work.then(
      () => true,
      (e: unknown) => {
        if (refusedAs(e) === "changed") from.v = version();
        problem(e);
        return false;
      },
    );
  const run = (work: Promise<unknown>) =>
    work.then(
      () => true,
      (e: unknown) => (problem(e), false),
    );

  const mentions = (me ? state.mentions[me] : Object.values(state.mentions)[0]) ?? [];
  // The community's name is the file's, set at each open. Only the name: Alto keeps it as what the file is called.
  useEffect(() => void alto.setTitle(state.community.name).catch(() => {}), [state.community.name]);
  // One made just now (its first open made it) starts with the name its file was given in New. After that the two go their own ways.
  useEffect(() => {
    if (!me || rank !== "owner" || state.community.name !== NEW_NAME || now() - state.community.at > STARTS_MS) return;
    const seen = saw();
    void typedName(worker.id).then((name) => (name ? send.communityEdit({ name: cut(name, LIMITS.communityName) }, seen) : undefined)).catch(() => {});
  }, [me, rank]);
  // The unread mentions, on Alto's tab; none once this view goes (removed from the community).
  useEffect(() => {
    alto.setBadge(mentions.length);
    return () => alto.setBadge(0);
  }, [mentions.length]);
  // Only the owner takes someone off the file (alto.liveWorkers.revoke), so their page does it for each person removed.
  const leaving = Object.entries(state.removed ?? {}).flatMap(([id, r]) => (r.onFile ? [id] : []));
  useEffect(() => {
    if (live && rank === "owner") for (const id of leaving) void alto.liveWorkers.revoke(worker.id, id).catch(() => {});
  }, [live, rank, leaving.join(" ")]);
  // The open channel's messages: its document, which this attach follows from view on (again after each reconnect).
  useEffect(() => {
    if (!channel) return;
    try {
      localStorage.setItem(LAST_KEY, channel.id);
    } catch {}
  }, [channel?.id]);
  // The open channel's and thread's messages: their documents, which this attach follows from view on (again after each reconnect).
  useEffect(() => {
    if (channel && live) void send.view(channel.id, thread?.id).catch(problem);
  }, [channel?.id, thread?.id, live]);

  /** What a dialog adds, by the dialog: once however often it is tried, and never later, when the dialog may be gone. */
  const sendOnce = useOnce(outbox);
  const [saves] = useState(() => new CommentSaves());
  useEffect(() => saves.online(live), [saves, live]);
  // What went wrong before is over once it is tried again.
  const once: typeof sendOnce = (key, send, how) => (setToasts([]), sendOnce(key, send, how));
  const canPostIn = (stream: string) => {
    const inThread = state.threads.find((t) => t.id === stream);
    const at = state.channels.find((c) => c.id === (inThread?.channel ?? stream));
    return canEdit && (isAdmin || !(at?.adminsOnly || inThread?.locked));
  };
  const { pending, returned, lost, uploads, post, sendMessage, arrived, keepLost, dismissLost } = useSend({
    worker,
    state,
    send,
    me,
    canPostIn,
    problem,
    onNotice: (text) => setToasts([{ id: Date.now(), text, problem: true }]),
    onStreamDeleted: (id) => setEditing((e) => (e?.what === "post" && e.channel.id === id ? undefined : e)),
  });
  // Alto wants to restart the page. For what else is open, a new channel's name, say, Alto looks for itself.
  useEffect(() => alto.onRestart(() => (saves.busy || unsent.onlyHere() ? false : undefined)), []);
  /** Says what is going on while it takes long, and then what went wrong, if anything did. */
  function busy(text: string, work: Promise<unknown>) {
    const id = Date.now();
    setToasts([{ id, text, busy: true }]);
    work.then(() => setToasts((all) => all.filter((t) => t.id !== id)), problem);
  }
  /** The menu it was picked in is closed: a toast says it. */
  const copy = (text: string) => {
    const id = Date.now();
    copyText(text).then(
      () => setToasts([{ id, text: "Copied", good: true }]),
      () => setToasts([{ id, text: "Couldn't copy", problem: true }]),
    );
  };
  const invite = () => void alto.share(worker.id).catch(problem);

  const alone = state.members.filter((m) => m.role).length <= 1;
  const nameOf = (id: string) => (state.members.find((m) => m.id === id) ?? state.agents.find((a) => a.id === id))?.name ?? "Someone";
  const sessions = useAgents(state, me, send);
  const agents = state.agents.filter((a) => a.endedAt === undefined);
  const working = agents.filter((a) => {
    const session = sessions.get(a.id);
    return session?.state === "working" && !session.why;
  });
  const addAgent = isAdmin && agents.length < LIMITS.agents ? (channel: string) => setEditing({ what: "agent", channel }) : undefined;
  const canPost = !!channel && canPostIn(channel.id);
  const cannotPost = canEdit && channel && !canPost ? `Only the owner and admins post in #${channel.name}.` : undefined;
  const threads = state.threads.filter((t) => t.channel === channel?.id);
  const openThread = (id: string) => setOpened({ id });
  const openChannel = (id: string, message?: string) => {
    setPicked(id);
    setGoTo(message === undefined ? undefined : { id: message });
    setOpened(undefined);
  };
  const { unreadThread, mentionsIn, unread, mentionable, mentionToasts, dismissMention } = useMentions({
    state,
    mentions,
    marks,
    me,
    channel,
    thread: inSight,
    agents,
    isAdmin,
    nameOf,
    onShow: (c, n, inThread) => {
      openChannel(c.id, inThread ? undefined : n.id);
      setOpened(inThread && { id: inThread.id, goTo: { id: n.id } });
    },
  });
  const deletePost = (t: Thread) => channel?.forum && (isAdmin || !t.count);
  // Files let go over the open thread go there, anywhere else to the channel.
  const dropping = useFileDrop(
    (over) => {
      const at = over.closest<HTMLElement>("[data-stream]")?.dataset.stream ?? channel?.id;
      return at && canPostIn(at) && (at === thread?.id || !channel?.forum) ? at : undefined;
    },
    (stream, files) => uploads.add(stream, files),
  );
  /** What both views take, the channel's and the thread's. */
  const both = (id: string) => ({
    documents,
    send,
    touched: state.touched,
    read: marks[id] ?? 0,
    me,
    members: state.members,
    agents: state.agents,
    working,
    canWrite: canEdit,
    isAdmin,
    worker,
    problem,
    returned,
    mentionable,
    uploads: uploads.uploads.filter((u) => u.stream === id),
    dropping: dropping === id,
    onAttach: (files: File[]) => uploads.add(id, files),
    onRetryUpload: (u: Parameters<typeof uploads.retry>[0]) => (setToasts([]), void uploads.retry(u)),
    onRemoveUpload: uploads.remove,
    onSend: (text: string, replyTo?: Answered) => sendMessage(channel!.id, id, text, replyTo),
    onArrived: arrived,
    onRetry: post,
    onEdit: (edit: CommentEdit) => run(saves.save(edit, (next) => send.edit(next, saw().page))),
    onLost: keepLost,
    onDelete: (m: Message) => setDeleting({ kind: "message", message: m, thread: state.threads.find((t) => t.root === m.id) }),
    onCopy: copy,
    onReact: (m: Message, emoji: string, on: boolean) => run(send.react(m.id, emoji, on)),
    onSeen: (m: { id: string; n: number }) => {
      // Sent before the stream is up, it waits for it.
      if (!shownInside() && m.n > (marks[id] ?? 0)) void send.seen(id, m.id).catch(() => {});
    },
    onInvite: invite,
  });
  const panel = useRef<{ stay: boolean }>({ stay: false }).current;
  const toMembers = () => ((panel.stay = true), setOpened(undefined));

  return (
    <Stopped value={!!connection?.degraded && connection.status === "stopped"}>
      <Panels
        className="community"
        glassHeader
        toggles={{ right: false }}
        sizes={{ right: ["296px", "240px", "420px"] }}
        headers={{
          left: <CommunityMenu name={state.community.name} isAdmin={isAdmin} canInvite={rank === "owner"} onInvite={invite} onDownload={() => busy("Preparing a copy", downloadCopy(worker, state.community.name))} canImport={rank === "owner" && state.isNew} onImport={(file) => busy("Bringing the copy in", importCopy(bringing, file))} onSettings={() => setEditing({ what: "community" })} onNewChannel={() => setEditing({ what: "channel", category: null })} onNewCategory={() => setEditing({ what: "category" })} />,
          main: channel && <Bar key={channel.id} channel={channel} pins={state.pins.filter((p) => p.channel === channel.id).map((p) => p.message)} pinned={() => send.pinned(channel.id)} threads={channel.forum ? [] : threads} unreadThread={unreadThread} onThread={openThread} inThread={!!thread} covered={covered} onMembers={toMembers} nameOf={nameOf} onPinned={(id) => setGoTo({ id })} isAdmin={isAdmin} viewOnly={!canEdit} onEdit={() => setEditing({ what: "channel", channel, category: channel.category })} onAgent={addAgent && (() => addAgent(channel.id))} onDelete={channel.id === state.community.welcome ? undefined : () => setDeleting({ kind: "channel", channel })} onShare={invite} />,
          right: thread && channel ? (
            <ThreadHead
              thread={thread}
              forum={channel.forum}
              isAdmin={isAdmin}
              mine={canEdit && thread.by === me}
              onBack={toMembers}
              onEdit={() => setEditing({ what: "thread", thread })}
              onSolved={(solved) => void run(send.threadEdit(thread.id, { solved }, saw()))}
              onLocked={(locked) => void run(send.threadEdit(thread.id, { locked }, saw()))}
              onDelete={deletePost(thread) ? () => setDeleting({ kind: "post", post: thread }) : undefined}
            />
          ) : (
            "Members"
          ),
        }}
        left={
          <ChannelList
            categories={categories}
            inCategory={inCategory}
            open={channel?.id}
            unread={unread}
            mentions={mentionsIn}
            isAdmin={isAdmin}
            me={member}
            rank={rank}
            onOpen={(id) => openChannel(id)}
            onNew={(category) => setEditing({ what: "channel", category })}
            onNewCategory={() => setEditing({ what: "category" })}
            onEdit={(c) => setEditing({ what: "channel", channel: c, category: c.category })}
            onAgent={addAgent}
            onDelete={(c) => setDeleting({ kind: "channel", channel: c })}
            welcome={state.community.welcome}
            onRenameCategory={(category) => setEditing({ what: "category", category })}
            onDeleteCategory={(category) => setDeleting({ kind: "category", category })}
            onMove={(c, category, index) => void run(send.channelMove(c.id, category, index, { ...saw(), ...after(inCategory(category), c, index) }))}
            onMoveCategory={(c, index) => void run(send.categoryMove(c.id, index, { ...saw(), ...after(categories, c, index) }))}
            onInvite={rank === "owner" ? invite : undefined}
          />
        }
        right={thread && channel ? (
          <StreamView
            key={thread.id}
            {...both(thread.id)}
            place={{ id: thread.id, label: thread.title, hint: channel.forum ? "Reply to this post" : "Message this thread", slow: { channel: channel.id, seconds: isAdmin ? 0 : channel.slow } }}
            start={<ThreadStart thread={thread} tags={channel.tags} />}
            canPost={canPostIn(thread.id)}
            cannotPost={cannotPost ?? (canEdit && !canPostIn(thread.id) ? (channel.forum ? "This post is locked." : "This thread is locked.") : undefined)}
            pinned={NONE}
            goTo={opened?.goTo}
            firstRun={false}
            pending={pending.filter((p) => p.thread === thread.id)}
          />
        ) : <MemberList members={state.members} agents={state.agents} sessions={sessions} channels={ordered} nameOf={nameOf} onEditAgent={(agent) => setEditing({ what: "agent", agent })} onRemoveAgent={(agent) => setDeleting({ kind: "agent", agent })} onShowAgent={(id) => void run(alto.agents.show(sessions.get(id)!.id))} here={state.here} me={me} rank={rank} onAdmin={(m, on) => void run(send.setAdmin(m.id, on, saw()))} onRemove={(member) => setDeleting({ kind: "member", member })} />}
      >
        <ThreadPanel opened={opened} thread={thread?.id} panel={panel} onCovered={setCovered} onClosed={() => setOpened(undefined)} />
        {channel?.forum ? (
          <ForumView
            key={channel.id}
            channel={channel}
            posts={threads}
            open={thread?.id}
            read={marks[channel.id] ?? 0}
            marks={marks}
            me={me}
            unread={unreadThread}
            nameOf={nameOf}
            canPost={canPost}
            cannotPost={cannotPost}
            onOpen={(t) => openThread(t.id)}
            onNew={() => setEditing({ what: "post", channel })}
            onSeen={both(channel.id).onSeen}
          />
        ) : channel ? (
          <StreamView
            key={channel.id}
            {...both(channel.id)}
            place={{ id: channel.id, label: `#${channel.name}`, hint: `Message #${channel.name}`, slow: { channel: channel.id, seconds: isAdmin ? 0 : channel.slow } }}
            start={<ChannelStart channel={channel} />}
            canPost={canPost}
            cannotPost={cannotPost}
            goTo={goTo}
            pinned={new Set(state.pins.filter((p) => p.channel === channel.id).map((p) => p.message))}
            firstRun={rank === "owner" && alone && channel.id === state.community.welcome}
            pending={pending.filter((p) => p.channel === channel.id && !p.thread)}
            threads={new Map(threads.map((t) => [t.root, t]))}
            unreadThread={unreadThread}
            onPin={(m, on) => void run(send.pin(m.id, on, saw()))}
            onThread={(m) => {
              const from = threads.find((t) => t.root === m.id);
              if (from) openThread(from.id);
              else setEditing({ what: "threadNew", root: m });
            }}
          />
        ) : (
          <div className="alone">
            <p>{isAdmin ? "No channels yet. Make one to start talking." : "No channels yet."}</p>
            {isAdmin && (
              <button type="button" className="solid-btn" onClick={() => setEditing({ what: "channel", category: null })}>
                New channel
              </button>
            )}
          </div>
        )}
      </Panels>
      <CommunityDialogs
        state={state}
        channel={channel}
        categories={categories}
        ordered={ordered}
        sessions={sessions}
        mentionable={mentionable}
        editing={editing}
        deleting={deleting}
        base={base.current}
        heldBack={heldBack}
        send={send}
        once={once}
        save={save}
        run={run}
        problem={problem}
        deletePost={deletePost}
        onLost={keepLost}
        onCloseEditing={() => setEditing((now) => (now === editing ? undefined : now))}
        onCloseDeleting={() => setDeleting(undefined)}
        onOpenChannel={(id) => base.current.of === editing && openChannel(id)}
        onOpenThread={(id) => base.current.of === editing && openThread(id)}
      />
      <Toasts connection={connection} canEdit={canEdit} toasts={[...lost, ...kept.toasts, ...toasts, ...mentionToasts]} onClose={(id) => (dismissLost(id), kept.close(id), setToasts((all) => all.filter((t) => t.id !== id)), dismissMention(id))} />
    </Stopped>
  );
}

/** A thread pins nothing. */
const NONE = new Set<string>();

/** Where something is put in `list`, by the one before it. */
const after = (list: { id: string }[], moved: { id: string }, index: number) => ({ after: index > 0 ? list.filter((t) => t.id !== moved.id).slice(0, index).at(-1)?.id ?? null : null });

/** For someone who was removed: only that, and what they wrote on this page and hadn't sent, to take with them. */
function Out({ threads }: { threads: Thread[] }) {
  const [words] = useState(() => unsent.all((id) => threads.some((t) => t.id === id)));
  if (!words.length) return <Alone>You were removed from this community.</Alone>;
  return (
    <div className="alone">
      <p role="alert">You were removed from this community. What you wrote and hadn't sent is still here.</p>
      <ul className="unsent" aria-label="What you wrote">
        {words.map((text, i) => (
          <li key={i} className="card">
            <p>{text}</p>
            <CopyButton text={text} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Alone({ children }: { children: string }) {
  return (
    <div className="alone" role="alert">
      <p>{children}</p>
    </div>
  );
}

/** Why a community didn't open. */
const said = (e: unknown) => (e instanceof CloudError && e.code === "signed-out" ? "Sign in to open a community: it lives in your account, with its members." : errorText(e));

/** The community Alto opened the app on, or one picked or made in Alto's file sheet. */
function start(): Promise<Opened> {
  return openFound("Community", "Open a community from Alto's Home.", said, (id) => openById(id, said));
}

showOpened(
  start(),
  (worker) => {
    openDrafts(worker.id);
    return <LiveCommunity worker={worker} />;
  },
  (why) => (
    <div className="alone" role="alert">{why}</div>
  ),
);
