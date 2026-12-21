// Community's page: one community, as Discord draws one. Its channels in the sidebar by category, the open channel's
// messages in the middle (stream.tsx), and its members in the right panel (⌘I). The state and the commands are the
// file's Statewire host's (backend/src/host.ts), over cloudTransport: the main state is every page's (each receives only
// its own read markers), and the open channel's messages are its document, which view asks for. Invite is Alto's Share
// sheet. The owner and admins make, change, order and delete channels and categories, pin messages, delete anyone's and
// remove people; the owner makes admins and lets the removed back in. Drawn with the kit (alto-ui/kit, .claude/skills/alto-app/design.md), in Stickies' and Welcome's words.
import "./styles.css";
import { Add01Icon, ArrowDown01Icon, ArrowUp01Icon, Delete02Icon, FolderAddIcon, HashtagIcon, MoreHorizontalIcon, PencilEdit02Icon, PinIcon, Settings01Icon, Share08Icon, UserAdd01Icon, UserBlock01Icon, UserGroupIcon, UserRemove01Icon, UserStar01Icon } from "@hugeicons/core-free-icons";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { cloudTransport } from "@alto-os/sdk/statewire";
import { Avatar, ChoiceField, Confirm, Dialog, GooeyPlus, IconButton, Item, Line, Menu, Pop, Sidebar, SidebarAccount, SidebarItem, SidebarSection, Sub, Switch, Toasts, useNarrow, Waiting, type Toast } from "alto-ui/kit";
import { Panels, usePanels } from "alto-ui/kit/panels";
import { useCanWrite } from "alto-ui/live";
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { StatewireSendError, useStatewire, type Statewire } from "statewire";
import { channelName, LIMITS, SLOW, STREAM_PROTOCOL, STREAM_SIZE, type Category, type Channel, type Member, type Message, type Removed, type State, type Stream } from "../backend/src/community";
import type { Commands } from "../backend/src/host";
import { useUploads } from "./files";
import { putBack, quoted, StreamView, when, type Pending } from "./stream";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

type Send = { [K in keyof Commands]: (...args: Parameters<Commands[K]>) => Promise<Awaited<ReturnType<Commands[K]>>> };
type Connection = Parameters<typeof Toasts>[0]["connection"];
type Documents = { get: (protocol: string, key?: readonly string[]) => unknown; subscribe: (listener: () => void) => () => void };

/** The person this page is (the host's me), for optimistic: their own read marker moves at once. */
let self: string | undefined;

/** This page's changes the file hasn't answered yet: what it renames, makes or reads shows at once. */
function optimistic(draft: State, command: Statewire.Command<Commands>) {
  if (command.method === "seen") {
    const [stream, id] = command.params;
    const c = draft.channels.find((ch) => ch.id === stream);
    if (self && c?.last?.id === id) {
      draft.reads[self] ??= {};
      draft.reads[self]![stream] = Math.max(draft.reads[self]![stream] ?? 0, c.last.n);
    }
  }
  if (command.method === "channelNew") {
    const [id, name, category] = command.params;
    if (!draft.channels.some((c) => c.id === id)) draft.channels.push({ id, name: channelName(name), topic: "", category, pos: draft.channels.filter((c) => c.category === category).length, adminsOnly: false, slow: 0, at: Date.now() });
  }
  if (command.method === "channelEdit") {
    const [id, changes] = command.params;
    const c = draft.channels.find((ch) => ch.id === id);
    if (c && changes.name !== undefined) c.name = channelName(changes.name) || c.name;
    if (c && changes.topic !== undefined) c.topic = changes.topic.trim();
    if (c && changes.adminsOnly !== undefined) c.adminsOnly = changes.adminsOnly;
    if (c && changes.slow !== undefined) c.slow = changes.slow;
  }
  if (command.method === "pin") {
    const [id, on] = command.params;
    if (!on) draft.pins = draft.pins.filter((p) => p.message !== id);
  }
  if (command.method === "categoryNew") {
    const [id, name] = command.params;
    if (!draft.categories.some((c) => c.id === id)) draft.categories.push({ id, name: name.trim(), pos: draft.categories.length });
  }
  if (command.method === "categoryRename") {
    const [id, name] = command.params;
    const c = draft.categories.find((x) => x.id === id);
    if (c) c.name = name.trim();
  }
  if (command.method === "communityEdit") {
    const [changes] = command.params;
    if (changes.name !== undefined) draft.community.name = changes.name.trim();
    if (changes.about !== undefined) draft.community.about = changes.about.trim();
  }
  if (command.method === "setAdmin") {
    const [user, on] = command.params;
    const m = draft.members.find((x) => x.id === user);
    if (m) m.admin = on;
  }
}

function LiveCommunity({ worker }: { worker: LiveWorker }) {
  const [transport] = useState(() => cloudTransport<State, Commands>(worker));
  const { state, commands, connection, documents } = useStatewire<State | undefined, Commands>({ transport, optimistic });
  const canEdit = useCanWrite(worker);
  const [me, setMe] = useState<string>();
  const live = connection.status === "connected";
  useEffect(() => {
    if (live) void commands.me().then(({ id }) => ((self = id), setMe(id)), () => {});
  }, [live, commands]);
  // Cut off, the page asks why: someone an admin removed is told so (the LiveWorker's door, index.ts), whatever they had open.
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
  }, [connection.degraded, worker]);
  if (gone) return <Alone>You were removed from this community.</Alone>;
  if (!state) return <Waiting connection={connection} worker={worker} what="community" />;
  return <CommunityPage worker={worker} state={state} send={commands as unknown as Send} documents={documents} me={me} canEdit={canEdit} connection={connection} live={live} />;
}

/** What the person is here: by Alto's role, and the community's admin list for an editor. */
type Rank = "owner" | "admin" | "member" | "guest";
const rankOf = (m?: Member): Rank => (m?.role === "owner" ? "owner" : m?.role === "editor" ? (m.admin ? "admin" : "member") : "guest");

/** The channel a page opens on: the last one this browser showed (a view setting), else the welcome channel. */
const LAST_KEY = "community:last-channel";
const lastShown = () => {
  try {
    return localStorage.getItem(LAST_KEY) ?? undefined;
  } catch {
    return undefined;
  }
};

/** A channel or category dialog: making one, or changing one. */
type Editing = { what: "channel"; channel?: Channel; category: string | null } | { what: "category"; category?: Category } | { what: "community" };

function CommunityPage({ worker, state, send, documents, me, canEdit, connection, live }: { worker: LiveWorker; state: State; send: Send; documents?: Documents; me?: string; canEdit: boolean; connection: Connection; live: boolean }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [picked, setPicked] = useState(lastShown);
  const [editing, setEditing] = useState<Editing>();
  const [deleting, setDeleting] = useState<{ channel: Channel } | { category: Category } | { message: Message } | { member: Member }>();
  const [goTo, setGoTo] = useState<{ id: string }>();
  const [pending, setPending] = useState<Pending[]>([]);
  /** Counts the messages put back in a composer, which then reads its draft again. */
  const [returned, setReturned] = useState(0);
  const [older, setOlder] = useState<Record<string, Stream>>({});

  const member = state.members.find((m) => m.id === me);
  const rank = me ? rankOf(member) : canEdit ? "member" : "guest";
  const isAdmin = rank === "owner" || rank === "admin";
  const categories = [...state.categories].sort((a, b) => a.pos - b.pos);
  const inCategory = (id: string | null) => state.channels.filter((c) => c.category === id).sort((a, b) => a.pos - b.pos);
  const ordered = [null, ...categories.map((c) => c.id)].flatMap(inCategory);
  const channel = state.channels.find((c) => c.id === picked) ?? state.channels.find((c) => c.id === state.community.welcome) ?? ordered[0];
  const marks = (me && state.reads[me]) || {};

  const problem = (e: unknown) => setToasts([{ id: Date.now(), text: errorText(e), problem: true }]);
  const run = (work: Promise<unknown>) =>
    work.then(
      () => true,
      (e: unknown) => (problem(e), false),
    );

  // The community's name is the file's.
  useEffect(() => void alto.setTitle(state.community.name).catch(() => {}), [state.community.name]);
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
    setGoTo(undefined);
    if (live) void send.view(channel.id).catch(problem);
  }, [channel?.id, live]);
  const stream = useSyncExternalStore(
    (listen) => documents?.subscribe(listen) ?? (() => {}),
    () => (channel ? (documents?.get(STREAM_PROTOCOL, [channel.id]) as Stream | undefined) : undefined),
  );
  // A sent message the file has now leaves the waiting ones.
  useEffect(() => {
    if (!stream || !pending.length) return;
    const have = new Set(stream.messages.map((m) => m.id));
    if (pending.some((p) => have.has(p.id))) setPending((all) => all.filter((p) => !have.has(p.id)));
  }, [stream]);

  function post(p: Pending) {
    setPending((all) => [...all.filter((x) => x.id !== p.id), { ...p, failed: false }]);
    send.send(p.channel, p.id, p.text, p.replyTo, p.files?.map((f) => f.id)).catch((e: unknown) => {
      if (p.files && e instanceof StatewireSendError && "code" in e.failure && e.failure.code === "no-file") {
        // Its files waited too long and were dropped, so no retry can send it: it goes back to be sent again, with the files uploaded anew.
        setPending((all) => all.filter((x) => x.id !== p.id));
        putBack(p.channel, p.text);
        setReturned((n) => n + 1);
        setToasts([{ id: Date.now(), text: "Not sent: its files had to be uploaded again. Send it once they are.", problem: true }]);
        // Last: with other files waiting there may not be room for all of these, which it says.
        return uploads.add(p.channel, p.files.map((f) => f.file));
      }
      setPending((all) => all.map((x) => (x.id === p.id ? { ...x, failed: true } : x)));
      problem(e);
    });
  }
  const uploads = useUploads(worker, (id) => send.discard(id), problem);
  async function readOlder(c: Channel, before: string): Promise<boolean> {
    try {
      const got = await send.history(c.id, before, STREAM_SIZE);
      setOlder((all) => {
        const known = new Map([...got.messages, ...(all[c.id]?.messages ?? [])].map((m) => [m.id, m]));
        return { ...all, [c.id]: { messages: [...known.values()].sort((a, b) => a.n - b.n), more: got.more } };
      });
      return got.messages.length > 0;
    } catch (e) {
      problem(e);
      return false;
    }
  }
  const invite = () => void alto.share(worker.id).catch(problem);

  const unread = (c: Channel) => !!c.last && c.id !== channel?.id && c.last.author !== me && c.last.n > (marks[c.id] ?? 0);
  const alone = state.members.filter((m) => m.role).length <= 1;
  const cannotPost = !canEdit ? undefined : channel?.adminsOnly && !isAdmin ? `Only the owner and admins post in #${channel.name}.` : undefined;

  return (
    <>
      <Panels
        className="community"
        glassHeader
        toggles={{ right: false }}
        sizes={{ right: ["296px", "240px", "420px"] }}
        headers={{
          left: <CommunityMenu name={state.community.name} isAdmin={isAdmin} canInvite={rank === "owner"} onInvite={invite} onSettings={() => setEditing({ what: "community" })} onNewChannel={() => setEditing({ what: "channel", category: null })} onNewCategory={() => setEditing({ what: "category" })} />,
          main: channel && <Bar key={channel.id} channel={channel} pins={state.pins.filter((p) => p.channel === channel.id).length} pinned={() => send.pinned(channel.id)} nameOf={(id) => state.members.find((m) => m.id === id)?.name ?? "Someone"} onPinned={(id) => setGoTo({ id })} isAdmin={isAdmin} viewOnly={!canEdit} onEdit={() => setEditing({ what: "channel", channel, category: channel.category })} onDelete={() => setDeleting({ channel })} onShare={invite} />,
          right: "Members",
        }}
        left={
          <ChannelList
            categories={categories}
            inCategory={inCategory}
            open={channel?.id}
            unread={unread}
            isAdmin={isAdmin}
            me={member}
            rank={rank}
            onOpen={setPicked}
            onNew={(category) => setEditing({ what: "channel", category })}
            onNewCategory={() => setEditing({ what: "category" })}
            onEdit={(c) => setEditing({ what: "channel", channel: c, category: c.category })}
            onDelete={(c) => setDeleting({ channel: c })}
            onRenameCategory={(category) => setEditing({ what: "category", category })}
            onDeleteCategory={(category) => setDeleting({ category })}
            onMove={(c, category, index) => void run(send.channelMove(c.id, category, index))}
            onMoveCategory={(c, index) => void run(send.categoryMove(c.id, index))}
            onInvite={rank === "owner" ? invite : undefined}
          />
        }
        right={<MemberList members={state.members} here={state.here} me={me} rank={rank} onAdmin={(m, on) => void run(send.setAdmin(m.id, on))} onRemove={(member) => setDeleting({ member })} />}
      >
        {channel ? (
          <StreamView
            key={channel.id}
            channel={channel}
            stream={stream}
            older={older[channel.id]}
            read={marks[channel.id] ?? 0}
            me={me}
            members={state.members}
            canWrite={canEdit}
            canPost={canEdit && !cannotPost}
            cannotPost={cannotPost}
            isAdmin={isAdmin}
            goTo={goTo}
            pinned={new Set(state.pins.filter((p) => p.channel === channel.id).map((p) => p.message))}
            firstRun={rank === "owner" && alone && channel.id === state.community.welcome}
            pending={pending.filter((p) => p.channel === channel.id)}
            worker={worker}
            problem={problem}
            returned={returned}
            uploads={uploads.uploads.filter((u) => u.channel === channel.id)}
            onAttach={(files) => uploads.add(channel.id, files)}
            onRetryUpload={(u) => (setToasts([]), void uploads.retry(u))}
            onRemoveUpload={uploads.remove}
            onSend={(text, replyTo) => {
              const files = uploads.uploads.filter((u) => u.channel === channel.id);
              post({ id: crypto.randomUUID(), channel: channel.id, text, ...(replyTo ? { replyTo } : {}), ...(files.length ? { files } : {}), at: Date.now() });
              uploads.sent(files.map((f) => f.id));
            }}
            onRetry={post}
            onEdit={(m, text) => run(send.edit(m.id, text))}
            onDelete={(m) => setDeleting({ message: m })}
            onReact={(m, emoji, on) => run(send.react(m.id, emoji, on))}
            onPin={(m, on) => void run(send.pin(m.id, on))}
            onSeen={(m) => {
              // Sent before the stream is up, it waits for it.
              if (m.n > (marks[channel.id] ?? 0)) void send.seen(channel.id, m.id).catch(() => {});
            }}
            onOlder={(before) => readOlder(channel, before)}
            onInvite={invite}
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
      {editing?.what === "channel" && <ChannelDialog editing={editing} categories={categories} onClose={() => setEditing(undefined)} onDone={(id) => setPicked(id)} send={send} problem={problem} />}
      {editing?.what === "category" && <CategoryDialog category={editing.category} onClose={() => setEditing(undefined)} send={send} problem={problem} />}
      {editing?.what === "community" && <CommunityDialog name={state.community.name} about={state.community.about} removed={state.removed ?? {}} onBack={(id) => void run(send.unkick(id))} onClose={() => setEditing(undefined)} send={send} problem={problem} />}
      <Confirm
        open={!!deleting}
        onOpenChange={(open) => !open && setDeleting(undefined)}
        title={!deleting ? "" : "channel" in deleting ? `Delete #${deleting.channel.name}?` : "category" in deleting ? `Delete ${deleting.category.name}?` : "member" in deleting ? `Remove ${deleting.member.name ?? deleting.member.id}?` : "Delete this message?"}
        action={deleting && "member" in deleting ? "Remove" : "Delete"}
        onAction={() => {
          if (!deleting) return;
          if ("channel" in deleting) return run(send.channelDelete(deleting.channel.id));
          if ("category" in deleting) return run(send.categoryDelete(deleting.category.id));
          if ("member" in deleting) return run(send.kick(deleting.member.id));
          return run(send.delete(deleting.message.id));
        }}
      >
        {!deleting ? "" : "channel" in deleting ? "Its messages are gone for everyone, for good." : "category" in deleting ? "Its channels stay, above every category." : "member" in deleting ? "They can't read or write here any more, and an invite link doesn't let them back in. Their messages stay." : "It's gone for everyone."}
      </Confirm>
      <Toasts connection={connection} canEdit={canEdit} toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

/** The left header: the community's name as a pill, with its menu. */
function CommunityMenu({ name, isAdmin, canInvite, onInvite, onSettings, onNewChannel, onNewCategory }: { name: string; isAdmin: boolean; canInvite: boolean; onInvite: () => void; onSettings: () => void; onNewChannel: () => void; onNewCategory: () => void }) {
  if (!isAdmin && !canInvite)
    return (
      <span className="community-name">
        <span>{name}</span>
      </span>
    );
  return (
    <Menu
      label={name}
      width={240}
      trigger={
        <button type="button" className="pill is-words community-name">
          <span>{name}</span>
        </button>
      }
    >
      {canInvite && (
        <Item icon={UserAdd01Icon} onSelect={onInvite}>
          Invite people
        </Item>
      )}
      {isAdmin && (
        <>
          <Item icon={Settings01Icon} onSelect={onSettings}>
            Community settings
          </Item>
          <Line />
          <Item icon={HashtagIcon} onSelect={onNewChannel}>
            New channel
          </Item>
          <Item icon={FolderAddIcon} onSelect={onNewCategory}>
            New category
          </Item>
        </>
      )}
    </Menu>
  );
}

/** The main header: the open channel's name (an admin's menu) and its topic; its pins, Members and Share across from them. */
function Bar({ channel, pins, pinned, nameOf, onPinned, isAdmin, viewOnly, onEdit, onDelete, onShare }: { channel: Channel; pins: number; pinned: () => Promise<Message[]>; nameOf: (id: string) => string; onPinned: (id: string) => void; isAdmin: boolean; viewOnly: boolean; onEdit: () => void; onDelete: () => void; onShare: () => void }) {
  const { toggle, isOpen } = usePanels();
  const narrow = useNarrow();
  const name = (
    <>
      <span className="hash" aria-hidden>
        #
      </span>
      <span>{channel.name}</span>
    </>
  );
  return (
    <div className="community-bar">
      <div className="bar-side">
        {isAdmin ? (
          <Menu label={`#${channel.name}`} trigger={<button type="button" className="pill is-words channel-pill">{name}</button>}>
            <Item icon={PencilEdit02Icon} onSelect={onEdit}>
              Edit channel
            </Item>
            <Item icon={Delete02Icon} danger onSelect={onDelete}>
              Delete channel
            </Item>
          </Menu>
        ) : (
          <p className="pill is-words channel-pill">{name}</p>
        )}
        {channel.topic && !narrow && (
          <p className="pill is-words topic">
            <span>{channel.topic}</span>
          </p>
        )}
      </div>
      <div className="bar-side">
        {viewOnly && (
          <p className="pill is-words">
            <span>View only</span>
          </p>
        )}
        <div className="pill">
          {pins > 0 && (
            <Pop label="Pinned messages" align="end" trigger={<IconButton icon={PinIcon} label="Pinned messages" />}>
              {(close) => <PinnedList key={pins} read={pinned} nameOf={nameOf} onPick={(id) => (close(), onPinned(id))} />}
            </Pop>
          )}
          <IconButton icon={UserGroupIcon} label="Members" shortcut="mod+i" on={isOpen("right")} onClick={() => toggle("right")} />
        </div>
        {narrow ? (
          <div className="pill">
            <IconButton icon={Share08Icon} label="Share" onClick={onShare} />
          </div>
        ) : (
          <button type="button" className="pill is-words" onClick={onShare}>
            <span>Share</span>
          </button>
        )}
      </div>
    </div>
  );
}

/** What is pinned in the open channel, the newest pin first; a press shows it in its place. */
function PinnedList({ read, nameOf, onPick }: { read: () => Promise<Message[]>; nameOf: (id: string) => string; onPick: (id: string) => void }) {
  const [list, setList] = useState<Message[]>();
  const [failed, setFailed] = useState(false);
  useEffect(() => void read().then(setList, () => setFailed(true)), []);
  return (
    <div className="pinned">
      <h3>Pinned messages</h3>
      {failed && <p className="quiet">They didn't load. Close this and open it again.</p>}
      {!list && !failed && <span className="spin" />}
      {list?.map((m) => (
        <button key={m.id} type="button" onClick={() => onPick(m.id)}>
          <span>
            <b>{nameOf(m.author)}</b> <time>{when(m.at)}</time>
          </span>
          <span>{quoted({ text: m.text, files: m.files?.length })}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The sidebar: the channels above every category, then a folding section for each category, in order. Unread ones are
 * in ink; the open one is gray. An admin's rows have a menu, and drag to another place.
 */
function ChannelList({ categories, inCategory, open, unread, isAdmin, me, rank, onOpen, onNew, onNewCategory, onEdit, onDelete, onRenameCategory, onDeleteCategory, onMove, onMoveCategory, onInvite }: {
  categories: Category[];
  inCategory: (id: string | null) => Channel[];
  open?: string;
  unread: (c: Channel) => boolean;
  isAdmin: boolean;
  me?: Member;
  rank: Rank;
  onOpen: (id: string) => void;
  onNew: (category: string | null) => void;
  onNewCategory: () => void;
  onEdit: (c: Channel) => void;
  onDelete: (c: Channel) => void;
  onRenameCategory: (c: Category) => void;
  onDeleteCategory: (c: Category) => void;
  onMove: (c: Channel, category: string | null, index: number) => void;
  onMoveCategory: (c: Category, index: number) => void;
  onInvite?: () => void;
}) {
  const { closeSheet, toggle } = usePanels();
  const [dragging, setDragging] = useState<Channel>();
  const [over, setOver] = useState<string>();

  const drop = (category: string | null, index: number) => (e: DragEvent) => {
    e.preventDefault();
    setOver(undefined);
    if (!dragging) return;
    // Within its own list, the places after it move up by one once it leaves.
    const list = inCategory(category);
    const from = list.findIndex((c) => c.id === dragging.id);
    onMove(dragging, category, from >= 0 && from < index ? index - 1 : index);
    setDragging(undefined);
  };
  const row = (c: Channel, i: number, list: Channel[]) => (
    <div
      key={c.id}
      className="channel-row"
      data-unread={unread(c) || undefined}
      data-over={over === c.id || undefined}
      draggable={isAdmin}
      onDragStart={(e) => (setDragging(c), e.dataTransfer.setData("text/plain", c.id), (e.dataTransfer.effectAllowed = "move"))}
      onDragEnd={() => (setDragging(undefined), setOver(undefined))}
      onDragOver={(e) => dragging && (e.preventDefault(), setOver(c.id))}
      onDrop={drop(c.category, i)}
    >
      <SidebarItem
        selected={c.id === open}
        onClick={() => (onOpen(c.id), closeSheet())}
        end={
          isAdmin && (
            <Menu label={`#${c.name}`} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
              <Item icon={PencilEdit02Icon} onSelect={() => onEdit(c)}>
                Edit channel
              </Item>
              <Item icon={ArrowUp01Icon} disabled={i === 0} onSelect={() => onMove(c, c.category, i - 1)}>
                Move up
              </Item>
              <Item icon={ArrowDown01Icon} disabled={i === list.length - 1} onSelect={() => onMove(c, c.category, i + 1)}>
                Move down
              </Item>
              {categories.length > 0 && (
                <Sub icon={FolderAddIcon} label="Move to">
                  {c.category !== null && <Item onSelect={() => onMove(c, null, inCategory(null).length)}>No category</Item>}
                  {categories
                    .filter((x) => x.id !== c.category)
                    .map((x) => (
                      <Item key={x.id} onSelect={() => onMove(c, x.id, inCategory(x.id).length)}>
                        {x.name}
                      </Item>
                    ))}
                </Sub>
              )}
              <Line />
              <Item icon={Delete02Icon} danger onSelect={() => onDelete(c)}>
                Delete channel
              </Item>
            </Menu>
          )
        }
      >
        <span className="channel-name">
          <span className="hash" aria-hidden>
            #
          </span>
          {c.name}
        </span>
      </SidebarItem>
    </div>
  );
  const top = inCategory(null);
  return (
    <Sidebar
      label="Channels"
      nav={isAdmin && <GooeyPlus label="Add" actions={[{ icon: HashtagIcon, label: "Channel", onSelect: () => onNew(null) }, { icon: FolderAddIcon, label: "Category", onSelect: onNewCategory }]} />}
      foot={
        me && (
          <Menu label="You" side="top" width={240} trigger={<SidebarAccount name={me.name ?? "You"} detail={RANK_WORDS[rank]} image={me.image} />}>
            <Item icon={UserGroupIcon} onSelect={() => toggle("right")}>
              Members
            </Item>
            {onInvite && (
              <Item icon={UserAdd01Icon} onSelect={onInvite}>
                Invite people
              </Item>
            )}
          </Menu>
        )
      }
    >
      <div className="channel-top" onDragOver={(e) => dragging && e.preventDefault()} onDrop={drop(null, top.length)}>
        {top.map((c, i) => row(c, i, top))}
      </div>
      {categories.map((cat, ci) => {
        const list = inCategory(cat.id);
        return (
          <div key={cat.id} onDragOver={(e) => dragging && e.preventDefault()} onDrop={drop(cat.id, list.length)}>
            <SidebarSection
              label={cat.name}
              end={
                isAdmin && (
                  <Menu label={cat.name} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
                    <Item icon={Add01Icon} onSelect={() => onNew(cat.id)}>
                      New channel here
                    </Item>
                    <Item icon={PencilEdit02Icon} onSelect={() => onRenameCategory(cat)}>
                      Rename
                    </Item>
                    <Item icon={ArrowUp01Icon} disabled={ci === 0} onSelect={() => onMoveCategory(cat, ci - 1)}>
                      Move up
                    </Item>
                    <Item icon={ArrowDown01Icon} disabled={ci === categories.length - 1} onSelect={() => onMoveCategory(cat, ci + 1)}>
                      Move down
                    </Item>
                    <Line />
                    <Item icon={Delete02Icon} danger onSelect={() => onDeleteCategory(cat)}>
                      Delete category
                    </Item>
                  </Menu>
                )
              }
            >
              {list.length ? list.map((c, i) => row(c, i, list)) : <p className="sidebar-empty">No channels</p>}
            </SidebarSection>
          </div>
        );
      })}
    </Sidebar>
  );
}

const RANK_WORDS: Record<Rank, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };

/**
 * The right panel: who is in the community, as Owner, Admins, Members and Guests, a dot on those who have it open now.
 * The owner makes and unmakes admins and removes anyone; an admin removes members and guests.
 */
function MemberList({ members, here, me, rank, onAdmin, onRemove }: { members: Member[]; here: string[]; me?: string; rank: Rank; onAdmin: (m: Member, on: boolean) => void; onRemove: (m: Member) => void }) {
  const isOwner = rank === "owner";
  const removes = (m: Member) => m.role !== "owner" && (isOwner || (rank === "admin" && !m.admin));
  const all = members.filter((m) => m.role).sort((a, b) => Number(here.includes(b.id)) - Number(here.includes(a.id)));
  const groups: [string, Member[]][] = [
    ["Owner", all.filter((m) => m.role === "owner")],
    ["Admins", all.filter((m) => m.role === "editor" && m.admin)],
    ["Members", all.filter((m) => m.role === "editor" && !m.admin)],
    ["Guests", all.filter((m) => m.role === "viewer")],
  ];
  return (
    <div className="members">
      {groups.map(
        ([label, list]) =>
          list.length > 0 && (
            <section key={label} className="member-group" aria-label={label}>
              <h3>{`${label} · ${list.length}`}</h3>
              <ul>
                {list.map((m) => (
                  <li key={m.id} className="member">
                    <span className="member-face" data-here={here.includes(m.id) || undefined}>
                      <Avatar name={m.name ?? m.id} image={m.image} size={28} />
                    </span>
                    <span className="member-name">
                      {m.name ?? m.id}
                      {m.id === me && <small> (you)</small>}
                      {here.includes(m.id) && <span className="sr-only">, here now</span>}
                    </span>
                    {removes(m) && (
                      <Menu label={m.name ?? m.id} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
                        {!isOwner || m.role !== "editor" ? null : m.admin ? (
                          <Item icon={UserRemove01Icon} onSelect={() => onAdmin(m, false)}>
                            Remove admin
                          </Item>
                        ) : (
                          <Item icon={UserStar01Icon} onSelect={() => onAdmin(m, true)}>
                            Make admin
                          </Item>
                        )}
                        <Item icon={UserBlock01Icon} danger onSelect={() => onRemove(m)}>
                          Remove from community
                        </Item>
                      </Menu>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </div>
  );
}

/** A dialog's form: its fields, Cancel, and the main button, which waits for the file's answer. */
function FormDialog({ title, about, action, ready, onClose, onSubmit, children }: { title: string; about?: string; action: string; ready: boolean; onClose: () => void; onSubmit: () => Promise<boolean>; children: ReactNode }) {
  const [busy, setBusy] = useState(false);
  const id = useRef(`form-${crypto.randomUUID()}`).current;
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      about={about}
      foot={
        <>
          <button type="button" className="outline-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={id} className="solid-btn" disabled={!ready || busy}>
            {action}
          </button>
        </>
      }
    >
      <form
        id={id}
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!ready || busy) return;
          setBusy(true);
          void onSubmit()
            .then((ok) => ok && onClose())
            .finally(() => setBusy(false));
        }}
      >
        {children}
      </form>
    </Dialog>
  );
}

function ChannelDialog({ editing, categories, send, problem, onClose, onDone }: { editing: Extract<Editing, { what: "channel" }>; categories: Category[]; send: Send; problem: (e: unknown) => void; onClose: () => void; onDone: (id: string) => void }) {
  const c = editing.channel;
  const [name, setName] = useState(c?.name ?? "");
  const [topic, setTopic] = useState(c?.topic ?? "");
  const [adminsOnly, setAdminsOnly] = useState(c?.adminsOnly ?? false);
  const [slow, setSlow] = useState(String(c?.slow ?? 0));
  const [category, setCategory] = useState<string>(editing.category ?? "");
  const kept = channelName(name);
  async function submit(): Promise<boolean> {
    try {
      if (c) {
        await send.channelEdit(c.id, { name, topic, adminsOnly, slow: Number(slow) });
        if ((c.category ?? "") !== category) await send.channelMove(c.id, category || null, Number.MAX_SAFE_INTEGER);
        return true;
      }
      const id = crypto.randomUUID();
      await send.channelNew(id, name, category || null);
      if (topic.trim() || adminsOnly || slow !== "0") await send.channelEdit(id, { topic, adminsOnly, slow: Number(slow) });
      onDone(id);
      return true;
    } catch (e) {
      problem(e);
      return false;
    }
  }
  return (
    <FormDialog title={c ? `Edit #${c.name}` : "New channel"} action={c ? "Save" : "Create"} ready={!!kept} onClose={onClose} onSubmit={submit}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <span className="field-hash" aria-hidden>
            #
          </span>
          <input autoComplete="off" autoFocus placeholder="new-channel" maxLength={LIMITS.name + 8} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
        {name && kept !== name && <small className="quiet">{kept ? `It will be #${kept}.` : "Use letters or digits."}</small>}
      </label>
      <label className="panel-named">
        <span>Topic</span>
        <span className="field">
          <input autoComplete="off" placeholder="What it's for" maxLength={LIMITS.topic} value={topic} onChange={(e) => setTopic(e.target.value)} />
        </span>
      </label>
      {categories.length > 0 && (
        <ChoiceField label="Category" value={category} options={[{ value: "", label: "No category" }, ...categories.map((x) => ({ value: x.id, label: x.name }))]} onChange={setCategory} />
      )}
      <ChoiceField label="Slow mode" value={slow} options={SLOW.map((s) => ({ value: String(s), label: s === 0 ? "Off" : s < 60 ? `One message every ${s} seconds` : `One message every ${s === 60 ? "minute" : `${s / 60} minutes`}` }))} onChange={setSlow} />
      <label className="panel-switch">
        <span>Only admins post</span>
        <Switch label="Only admins post" on={adminsOnly} onChange={setAdminsOnly} />
      </label>
    </FormDialog>
  );
}

function CategoryDialog({ category, send, problem, onClose }: { category?: Category; send: Send; problem: (e: unknown) => void; onClose: () => void }) {
  const [name, setName] = useState(category?.name ?? "");
  const submit = () => tried(category ? send.categoryRename(category.id, name) : send.categoryNew(crypto.randomUUID(), name), problem);
  return (
    <FormDialog title={category ? `Rename ${category.name}` : "New category"} about={category ? undefined : "Categories group channels in the sidebar."} action={category ? "Save" : "Create"} ready={!!name.trim()} onClose={onClose} onSubmit={submit}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.categoryName} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
      </label>
    </FormDialog>
  );
}

/** The community's settings: its name, what it is for and, for the owner, who was removed. */
function CommunityDialog({ name: was, about: wasAbout, removed, onBack, send, problem, onClose }: { name: string; about: string; removed: Record<string, Removed>; onBack: (id: string) => void; send: Send; problem: (e: unknown) => void; onClose: () => void }) {
  const [name, setName] = useState(was);
  const [about, setAbout] = useState(wasAbout);
  return (
    <FormDialog title="Community settings" action="Save" ready={!!name.trim()} onClose={onClose} onSubmit={() => tried(send.communityEdit({ name, about }), problem)}>
      <label className="panel-named">
        <span>Name</span>
        <span className="field">
          <input autoComplete="off" autoFocus maxLength={LIMITS.communityName} value={name} onChange={(e) => setName(e.target.value)} />
        </span>
      </label>
      <label className="panel-named">
        <span>About</span>
        <span className="field">
          <textarea rows={3} maxLength={LIMITS.about} placeholder="What this community is for" value={about} onChange={(e) => setAbout(e.target.value)} />
        </span>
      </label>
      {Object.keys(removed).length > 0 && (
        <section className="panel-named" aria-label="Removed">
          <span>Removed</span>
          <ul className="removed">
            {Object.entries(removed).map(([id, r]) => (
              <li key={id}>
                <span>{r.name ?? id}</span>
                <button type="button" className="tb" onClick={() => onBack(id)}>
                  Let back in
                </button>
              </li>
            ))}
          </ul>
          <small className="quiet">Someone let back in needs a new invite.</small>
        </section>
      )}
    </FormDialog>
  );
}

/** Whether `work` worked; what went wrong is said. */
const tried = (work: Promise<unknown>, problem: (e: unknown) => void) =>
  work.then(
    () => true,
    (e: unknown) => (problem(e), false),
  );

function Alone({ children }: { children: string }) {
  return (
    <div className="alone" role="alert">
      <p>{children}</p>
    </div>
  );
}

/** The community Alto opened the app on, or one picked or made in Alto's file sheet. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  try {
    const id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Community" }))?.ids[0];
    if (!id) return { problem: "Open a community from Alto's Home." };
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    if (e instanceof CloudError && e.code === "signed-out") return { problem: "Sign in to open a community: it lives in your account, with its members." };
    return { problem: errorText(e) };
  }
}

void start().then(({ worker, problem }) => createRoot(document.getElementById("root")!).render(worker ? <LiveCommunity worker={worker} /> : <Alone>{problem ?? ""}</Alone>));
