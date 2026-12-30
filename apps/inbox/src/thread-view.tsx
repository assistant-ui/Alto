// Sidebar thread list, header bar, open thread view, and composer session menu for Inbox.
import { Add01Icon, ArchiveIcon, ArchiveArrowUpIcon, ArrowUp02Icon, ComputerIcon, Delete02Icon, Link01Icon, LinkSquare02Icon, StopCircleIcon, Unlink01Icon } from "@hugeicons/core-free-icons";
import { alto, type AgentSession } from "@alto-os/sdk";
import { commitFirst, composing } from "alto-ui/keys";
import { Icon, IconButton, Item, Line, Menu, Notice, ShimmerText, Sidebar, SidebarGroup, SidebarItem, SidebarSection, TooLong, useNarrow } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";
import { usePanels } from "alto-ui/kit/panels";
import { useFoot } from "alto-ui/use-foot";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_CHARS, type Message, type Thread, type ThreadSession } from "../shared/inbox";
import { sessionWords, type SessionPick } from "./sessions";

/** What stands in a thread's box. */
export type Box = { text: string; sending?: boolean };
export const EMPTY: Box = { text: "" };

/** "Today", "Yesterday", or the day: how the sidebar groups threads. */
export function dayOf(at: number): string {
  const day = new Date(at).setHours(0, 0, 0, 0);
  const today = new Date().setHours(0, 0, 0, 0);
  if (day === today) return "Today";
  if (day === today - 86_400_000) return "Yesterday";
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A session's dot: gray until its state is known and while its computer is offline, navy while it works, red when it failed, faint once it ended. */
const Dot = ({ state }: { state?: AgentSession["state"] }) => <span className="inbox-dot" data-state={state} aria-hidden />;

/** The sidebar: the threads by day, each with Archive under the pointer, and the archived ones in their own section. */
export function ThreadList({ groups, archived, open, sessions, canEdit, onOpen, onArchive, onUnarchive }: {
  groups: Map<string, Thread[]>;
  archived: Thread[];
  open?: string;
  sessions: Map<string, AgentSession>;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onArchive: (t: Thread) => void;
  onUnarchive: (t: Thread) => void;
}) {
  const { closeSheet, isOpen, toggle } = usePanels();
  const narrow = useNarrow();
  // On a phone the threads come first, as Stickies' board is a list there: the page opens on them.
  useEffect(() => {
    if (narrow && groups.size && !isOpen("left")) toggle("left");
  }, []);
  return (
    <Sidebar label="Threads">
      <SidebarSection label="Threads">
        {[...groups].map(([day, threads]) => (
          <SidebarGroup key={day} label={day}>
            {threads.map((t) => (
              <SidebarItem
                key={t.id}
                selected={t.id === open}
                note={t.session && <Dot state={sessions.get(t.session.id)?.state} />}
                end={canEdit && <IconButton icon={ArchiveIcon} label="Archive" size={16} onClick={() => onArchive(t)} />}
                onClick={() => (onOpen(t.id), closeSheet())}
              >
                {t.title || "New thread"}
              </SidebarItem>
            ))}
          </SidebarGroup>
        ))}
      </SidebarSection>
      {archived.length > 0 && (
        <SidebarSection label="Archived" defaultOpen={false}>
          {archived.map((t) => (
            <SidebarItem
              key={t.id}
              selected={t.id === open}
              end={canEdit && <IconButton icon={ArchiveArrowUpIcon} label="Unarchive" size={16} onClick={() => onUnarchive(t)} />}
              onClick={() => (onOpen(t.id), closeSheet())}
            >
              {t.title || "New thread"}
            </SidebarItem>
          ))}
        </SidebarSection>
      )}
    </Sidebar>
  );
}

/** The main panel's header: New thread and the open thread's name with its menu; its session on the right. */
export function Bar({ thread, canEdit, mayEnd, state, onAdd, onDelete, onEnd, onDetach, onShow, onArchive, onUnarchive }: {
  thread?: Thread;
  canEdit: boolean;
  state?: AgentSession["state"];
  onAdd: () => void;
  onDelete: (t: Thread) => void;
  onEnd: (t: Thread) => void;
  onDetach: (t: Thread) => void;
  onShow: (t: Thread) => void;
  /** The thread's session is the viewer's own, started by Inbox: End session is theirs. */
  mayEnd: boolean;
  onArchive: (t: Thread) => void;
  onUnarchive: (t: Thread) => void;
}) {
  return (
    <div className="inbox-bar">
      <div className="bar-side">
        {canEdit && (
          <div className="pill">
            <IconButton icon={Add01Icon} label="New thread" shortcut="mod+n" onClick={onAdd} />
          </div>
        )}
        {thread &&
          (canEdit ? (
            <Menu
              label="Thread"
              trigger={
                <button type="button" className="pill is-words">
                  <span>{thread.title || "New thread"}</span>
                </button>
              }
            >
              {thread.archived ? (
                <Item icon={ArchiveArrowUpIcon} onSelect={() => onUnarchive(thread)}>
                  Unarchive
                </Item>
              ) : (
                <Item icon={ArchiveIcon} onSelect={() => onArchive(thread)}>
                  Archive thread
                </Item>
              )}
              <Item icon={Delete02Icon} danger onSelect={() => onDelete(thread)}>
                Delete thread
              </Item>
            </Menu>
          ) : (
            <p className="pill is-words">
              <span>{thread.title || "New thread"}</span>
            </p>
          ))}
      </div>
      <div className="bar-side">
        {!canEdit && (
          <p className="pill is-words">
            <span>View only</span>
          </p>
        )}
        {thread?.session && (
          <Menu
            label="Session"
            align="end"
            trigger={
              <button type="button" className="pill is-words inbox-session" aria-label={sessionWords(thread.session)}>
                <Dot state={state} />
                <span>{sessionWords(thread.session)}</span>
              </button>
            }
          >
            {canEdit ? (
              <>
                <Item icon={LinkSquare02Icon} onSelect={() => onShow(thread)}>
                  Open in Agents
                </Item>
                <Item icon={Unlink01Icon} onSelect={() => onDetach(thread)}>
                  Detach
                </Item>
                {mayEnd && (
                  <Item icon={StopCircleIcon} danger onSelect={() => onEnd(thread)}>
                    End session
                  </Item>
                )}
              </>
            ) : (
              <Item disabled>{thread.session.name}</Item>
            )}
          </Menu>
        )}
      </div>
    </div>
  );
}

/**
 * One thread: its messages in a column that scrolls under the header, the person's on a sheet as a sticky is and the
 * agent's on the ground, and the composer below them. A thread with nothing in it yet shows its orb.
 */
export function ThreadView({ thread, messages, box: { text, sending }, onType, ending, canEdit, focus, pick, state, ended, onSend, onUnarchive }: {
  thread: Thread;
  messages: Message[];
  box: Box;
  onType: (text: string) => void;
  ending: ThreadSession[];
  canEdit: boolean;
  focus: number;
  pick: SessionPick;
  state?: AgentSession["state"];
  /** Its session ended: what it was called. */
  ended?: string;
  /** Whether it was sent. */
  onSend: () => Promise<boolean>;
  onUnarchive: () => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // At the newest message as one comes and as the composer grows, until the person goes up to read.
  const foot = useFoot(scroller, 48);
  useEffect(() => {
    if (focus) box.current?.focus();
  }, [focus]);

  const { length } = [...text];
  const long = length > MAX_CHARS;
  async function submit(e?: FormEvent) {
    e?.preventDefault();
    if (!long && (await onSend())) foot.toFoot();
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !composing(e) && !commitFirst(e)) void submit(e);
  };

  return (
    <div className="thread">
      <div ref={scroller} className="thread-scroll" {...foot.handlers}>
        {!messages.length ? (
          <div className="thread-empty">
            <Orb seed={thread.session?.name ?? thread.id} size={96} radius={48} />
            <p>{thread.session ? `Write to ${sessionWords(thread.session)}.` : "Write something, and an agent on your host starts to answer it."}</p>
          </div>
        ) : (
          <ol className="messages" aria-label="Messages">
            {messages.map((m) =>
              m.from === "person" ? (
                <li key={m.id} className="said">
                  {m.text}
                </li>
              ) : (
                <li key={m.id} className="answer">
                  <span className="by">{m.by || "Agent"}</span>
                  <p>{m.text}</p>
                </li>
              ),
            )}
            {state === "offline" && messages.at(-1)?.from === "person" && <li className="answer">{`${thread.session?.host || "Its host"} is offline. The agent answers once it is back.`}</li>}
            {(state === "working" || state === "starting") && (
              <li className="answer">
                <ShimmerText>{state === "working" ? "Working…" : "Starting…"}</ShimmerText>
              </li>
            )}
          </ol>
        )}
        {ended && !thread.archived && (
          <div className="thread-note">
            <Notice title="This thread's session ended" action={canEdit ? { label: "Continue in a new session", run: () => void pick.start(thread) } : undefined}>
              {`${ended} stopped. A new session reads this thread first.`}
            </Notice>
          </div>
        )}
      </div>
      {thread.archived ? (
        <div className="composer archived">
          <Notice title="Archived" action={canEdit ? { label: "Unarchive", run: onUnarchive } : undefined}>
            Unarchive it to write here. Its next message starts a session.
          </Notice>
        </div>
      ) : canEdit && (
        <form className="field composer" aria-label="Write" onSubmit={submit}>
          <textarea ref={box} aria-label="Message" rows={1} placeholder="Write a message" value={text} onChange={(e) => onType(e.target.value)} onKeyDown={onKey} />
          <SessionMenu thread={thread} pick={pick} state={state} ending={ending} />
          <IconButton type="submit" icon={ArrowUp02Icon} label="Send" className="send" disabled={!text.trim() || sending || long} />
          <TooLong length={length} most={MAX_CHARS} />
        </form>
      )}
    </div>
  );
}

/**
 * The composer's session menu, as Board's composer has its agent picker: the thread's session, the others that have
 * this file open (read as it opens), New session…, Another session… (Alto's picker of the person's live sessions), and
 * Detach.
 */
function SessionMenu({ thread, pick, state, ending }: { thread: Thread; pick: SessionPick; state?: AgentSession["state"]; /** Those that can't be picked any more. */ ending: ThreadSession[] }) {
  const [open, setOpen] = useState<AgentSession[]>();
  const read = (shown: boolean) => {
    if (!shown) return;
    alto.agents.list().then(setOpen, () => setOpen([]));
  };
  const bound = thread.session;
  const others = (open ?? []).filter((s) => s.id !== bound?.id && !ending.some((e) => e.id === s.id));
  return (
    <Menu
      label="Session"
      tip={bound ? sessionWords(bound) : "Session"}
      side="top"
      align="end"
      width={280}
      onOpenChange={read}
      trigger={<button type="button" className="ib composer-session" aria-label="Session">{bound ? <Dot state={open?.find((s) => s.id === bound.id)?.state ?? state} /> : <Icon name={ComputerIcon} />}</button>}
    >
      {bound && (
        <Item checked media={<Dot state={open?.find((s) => s.id === bound.id)?.state ?? state} />} end={bound.host || undefined} onSelect={() => {}}>
          {bound.name}
        </Item>
      )}
      {others.map((s) => (
        <Item key={s.id} media={<Dot state={s.state} />} end={s.host || undefined} onSelect={() => void pick.attach(thread, s.id)}>
          {s.name}
        </Item>
      ))}
      {(bound || others.length > 0) && <Line />}
      <Item icon={Add01Icon} onSelect={() => void pick.start(thread)}>
        New session…
      </Item>
      <Item icon={Link01Icon} onSelect={() => void pick.attach(thread)}>
        Another session…
      </Item>
      {bound && (
        <>
          <Line />
          <Item icon={Unlink01Icon} onSelect={() => void pick.detach(thread)}>
            Detach
          </Item>
        </>
      )}
    </Menu>
  );
}
