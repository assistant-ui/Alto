import { ArrowLeft01Icon, BotIcon, BubbleChatIcon, CheckmarkCircle02Icon, Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon, PinIcon, Share08Icon, SquareLock01Icon, SquareUnlock01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { ago } from "alto-ui/ago";
import { IconButton, Item, Menu, Pop } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { useMinute } from "alto-ui/use-minute";
import { useEffect, useRef, useState } from "react";
import { plain, quoted, type Channel, type Message, type Thread } from "../shared/community";
import { replies, TagList } from "./forum";
import { when } from "./message-row";

/**
 * Keeps the right panel in step with the open thread: opening one opens the panel, closing the panel closes the thread,
 * and a thread that goes (another channel, or deleted) leaves the panel as it was before it, unless the person went back
 * to the members (`panel.stay`). A window that turns narrow closes nothing: the thread waits behind the panel's button, as
 * a sheet would cover what the person is at (`onCovered`), and is beside the channel again in a wide one.
 */
export function ThreadPanel({ opened, thread, panel, onCovered, onClosed }: { opened?: { id: string }; thread?: string; panel: { stay: boolean }; onCovered: (on: boolean) => void; onClosed: () => void }) {
  const { isOpen, toggle, narrow } = usePanels();
  const open = isOpen("right");
  const before = useRef(open);
  /** The thread was opened on a narrow page: how its panel is in a wide one isn't known yet. */
  const fromNarrow = useRef(false);
  useEffect(() => {
    if (!thread) return;
    if (!open) toggle("right");
  }, [opened, thread]);
  const was = useRef({ open, thread, narrow });
  useEffect(() => {
    const { open: wasOpen, thread: wasThread, narrow: wasNarrow } = was.current;
    was.current = { open, thread, narrow };
    if (thread && !wasThread) {
      before.current = wasOpen;
      fromNarrow.current = narrow;
    }
    if (thread && narrow !== wasNarrow) {
      if (narrow) return onCovered(true);
      if (fromNarrow.current) before.current = open;
      fromNarrow.current = false;
      if (!open) toggle("right");
      return;
    }
    if (!thread && wasThread) {
      if (open && wasOpen && !before.current && !panel.stay) toggle("right");
      panel.stay = false;
    }
    if (!thread || !wasOpen || open) return;
    // Kept a moment, so it doesn't turn into the members as the panel slides away.
    const soon = setTimeout(onClosed, 300);
    return () => clearTimeout(soon);
  }, [open, thread, narrow]);
  useEffect(() => void ((open || !thread) && onCovered(false)), [open, thread]);
  return null;
}

/** The right header with a thread open: back to the members, its title, and what its author and admins do with it. */
export function ThreadHead({ thread, forum, isAdmin, mine, onBack, onEdit, onSolved, onLocked, onDelete }: { thread: Thread; forum: boolean; isAdmin: boolean; mine: boolean; onBack: () => void; onEdit: () => void; onSolved: (on: boolean) => void; onLocked: (on: boolean) => void; onDelete?: () => void }) {
  return (
    <div className="thread-head">
      <IconButton icon={ArrowLeft01Icon} label="Back to members" onClick={onBack} />
      <span>{thread.title}</span>
      {(isAdmin || mine) && (
        <Menu label={thread.title} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label={forum ? "Post options" : "Thread options"} />}>
          {forum && (
            <Item icon={CheckmarkCircle02Icon} onSelect={() => onSolved(!thread.solved)}>
              {thread.solved ? "Mark as not solved" : "Mark as solved"}
            </Item>
          )}
          <Item icon={PencilEdit02Icon} onSelect={onEdit}>
            {forum ? "Edit title and tags" : "Rename thread"}
          </Item>
          {isAdmin && (
            <Item icon={thread.locked ? SquareUnlock01Icon : SquareLock01Icon} onSelect={() => onLocked(!thread.locked)}>
              {thread.locked ? "Unlock" : "Lock"}
            </Item>
          )}
          {onDelete && (
            <Item icon={Delete02Icon} danger onSelect={onDelete}>
              Delete post
            </Item>
          )}
        </Menu>
      )}
    </div>
  );
}

/** The top of a channel's history: what it is. */
export const ChannelStart = ({ channel }: { channel: Channel }) => (
  <div className="channel-start">
    <h2>{`Welcome to #${channel.name}`}</h2>
    <p>{channel.topic || `This is the start of #${channel.name}.`}</p>
  </div>
);

/** The top of a thread: its title, and a post's tags. */
export const ThreadStart = ({ thread, tags }: { thread: Thread; tags: string[] }) => (
  <div className="channel-start">
    <h2>{thread.title}</h2>
    <TagList thread={thread} tags={tags} />
  </div>
);

/** The main header: the open channel's name (an admin's menu) and its topic; its threads, pins, Members and Share across from them. */
export function Bar({ channel, pins, pinned, threads, unreadThread, onThread, inThread, covered, onMembers, nameOf, onPinned, isAdmin, viewOnly, onEdit, onAgent, onDelete, onShare }: { channel: Channel; pins: string[]; pinned: () => Promise<Message[]>; threads: Thread[]; unreadThread: (t: Thread) => boolean; onThread: (id: string) => void; inThread: boolean; /** The open thread waits behind the panel (ThreadPanel). */ covered: boolean; onMembers: () => void; nameOf: (id: string) => string; onPinned: (id: string) => void; isAdmin: boolean; viewOnly: boolean; onEdit: () => void; onAgent?: () => void; onDelete?: () => void; onShare: () => void }) {
  useMinute();
  const { toggle, isOpen, narrow } = usePanels();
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
            {onAgent && (
              <Item icon={BotIcon} onSelect={onAgent}>
                Add an agent
              </Item>
            )}
            {onDelete && (
              <Item icon={Delete02Icon} danger onSelect={onDelete}>
                Delete channel
              </Item>
            )}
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
          {threads.length > 0 && (
            <Pop label="Threads" align="end" trigger={<IconButton icon={BubbleChatIcon} fresh={threads.some(unreadThread)} label={threads.some(unreadThread) ? "Threads, with new replies" : "Threads"} />}>
              {(close) => (
                <div className="pinned">
                  <h3>Threads</h3>
                  {[...threads].sort((a, b) => (b.last?.at ?? b.at) - (a.last?.at ?? a.at)).map((t) => (
                    <button key={t.id} type="button" data-unread={unreadThread(t) || undefined} onClick={() => (close(), onThread(t.id))}>
                      <span>
                        <b>{t.title}</b>
                        {unreadThread(t) && <span className="sr-only">, new replies</span>}
                      </span>
                      <span>{`${replies(t.count)} · ${ago(t.last?.at ?? t.at)}`}</span>
                    </button>
                  ))}
                </div>
              )}
            </Pop>
          )}
          {pins.length > 0 && (
            <Pop label="Pinned messages" align="end" trigger={<IconButton icon={PinIcon} label="Pinned messages" />}>
              {(close) => <PinnedList key={pins.join()} read={pinned} nameOf={nameOf} onPick={(id) => (close(), onPinned(id))} />}
            </Pop>
          )}
          <IconButton swap icon={covered ? ArrowLeft01Icon : UserGroupIcon} label={covered ? `Back to the ${channel.forum ? "post" : "thread"}` : "Members"} shortcut="mod+i" on={isOpen("right") && !inThread} onClick={() => (inThread && isOpen("right") ? onMembers() : toggle("right"))} />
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
      {failed && <p role="alert" className="quiet">They didn't load. Close this and open it again.</p>}
      {!list && !failed && <span className="spin" />}
      {list?.map((m) => (
        <button key={m.id} type="button" onClick={() => onPick(m.id)}>
          <span>
            <b>{nameOf(m.author)}</b> <time>{when(m.at)}</time>
          </span>
          <span>{quoted({ text: plain(m.text), files: m.files?.length })}</span>
        </button>
      ))}
    </div>
  );
}
