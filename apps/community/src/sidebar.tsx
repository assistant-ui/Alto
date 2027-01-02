import { Add01Icon, ArrowDown01Icon, ArrowUp01Icon, BotIcon, Delete02Icon, Download01Icon, FolderAddIcon, HashtagIcon, MoreHorizontalIcon, PencilEdit02Icon, Settings01Icon, Upload01Icon, UserAdd01Icon, UserGroupIcon } from "@hugeicons/core-free-icons";
import { GooeyPlus, IconButton, Item, Line, Menu, Sidebar, SidebarAccount, SidebarItem, SidebarSection, Sub } from "alto-ui/kit";
import { usePanels } from "alto-ui/kit/panels";
import { memo, useRef, useState, type DragEvent, type RefObject } from "react";
import type { Category, Channel, Member, Rank } from "../shared/community";
import { RANK_WORDS } from "./members";

/** The left header: the community's name as a pill, with its menu. */
export function CommunityMenu({ name, isAdmin, canInvite, onInvite, onDownload, canImport, onImport, onSettings, onNewChannel, onNewCategory }: { name: string; isAdmin: boolean; canInvite: boolean; onInvite: () => void; onDownload: () => void; canImport: boolean; onImport: (file: File) => void; onSettings: () => void; onNewChannel: () => void; onNewCategory: () => void }) {
  const picker = useRef<HTMLInputElement>(null);
  return (
    <>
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
            <Line />
          </>
        )}
        <Item icon={Download01Icon} onSelect={onDownload}>
          Download a copy
        </Item>
        {canImport && (
          <Item icon={Upload01Icon} onSelect={() => picker.current?.click()}>
            Bring in a copy
          </Item>
        )}
      </Menu>
      <input ref={picker} type="file" accept=".json,application/json" hidden aria-label="Copy to bring in" onChange={(e) => {
        const file = e.target.files?.[0];
        // The same file may be picked again.
        e.target.value = "";
        // Somebody may have written meanwhile: the host then says why it can't come in.
        if (file) onImport(file);
      }} />
    </>
  );
}

/**
 * The sidebar: the channels above every category, then a folding section for each category, in order. Unread ones are
 * in ink, and stay in view while their category is folded; the open one is gray. An admin's rows have a menu, and drag to
 * another place.
 */
export function ChannelList({ categories, inCategory, open, unread, mentions, isAdmin, me, rank, onOpen, onNew, onNewCategory, onEdit, onAgent, onDelete, welcome, onRenameCategory, onDeleteCategory, onMove, onMoveCategory, onInvite }: {
  categories: Category[];
  inCategory: (id: string | null) => Channel[];
  open?: string;
  unread: (c: Channel) => boolean;
  /** How many messages in it mention the person that they haven't read. */
  mentions: (c: Channel) => number;
  isAdmin: boolean;
  me?: Member;
  rank: Rank;
  onOpen: (id: string) => void;
  onNew: (category: string | null) => void;
  onNewCategory: () => void;
  onEdit: (c: Channel) => void;
  /** Adds an agent to the channel of this id. */
  onAgent?: (channel: string) => void;
  onDelete: (c: Channel) => void;
  /** The channel new members land in, which can't be deleted. */
  welcome: string;
  onRenameCategory: (c: Category) => void;
  onDeleteCategory: (c: Category) => void;
  onMove: (c: Channel, category: string | null, index: number) => void;
  onMoveCategory: (c: Category, index: number) => void;
  onInvite?: () => void;
}) {
  const { closeSheet, toggle } = usePanels();
  const [dragging, setDragging] = useState<Channel>();
  /** The line where a drop goes: "above" or "below", and the channel's id. */
  const [over, setOver] = useState<string>();

  const drop = (category: string | null, index: number) => (e: DragEvent) => {
    e.preventDefault();
    setOver(undefined);
    if (!dragging) return;
    // A row is inside its list, which takes a drop too: as its end.
    e.stopPropagation();
    // Within its own list, the places after it move up by one once it leaves.
    const list = inCategory(category);
    const from = list.findIndex((c) => c.id === dragging.id);
    onMove(dragging, category, from >= 0 && from < index ? index - 1 : index);
    setDragging(undefined);
  };
  const half = (e: DragEvent) => {
    const { top, height } = e.currentTarget.getBoundingClientRect();
    return e.clientY < top + height / 2 ? "above" : "below";
  };
  /** Over a list but none of its rows: a drop goes to its end. */
  const overEnd = (list: Channel[]) => (e: DragEvent) => dragging && (e.preventDefault(), setOver(`below ${list.at(-1)?.id}`));
  const acts = useRef<RowActs>(null!);
  acts.current = {
    onOpen: (c) => (onOpen(c.id), closeSheet()),
    onEdit,
    onAgent,
    onDelete,
    onMove: (c, by) => onMove(c, c.category, inCategory(c.category).findIndex((x) => x.id === c.id) + by),
    onMoveTo: (c, category) => onMove(c, category, inCategory(category).length),
    onDrag: (c) => (setDragging(c), setOver(undefined)),
    onDragOver: (c, e) => dragging && (e.preventDefault(), e.stopPropagation(), setOver(`${half(e)} ${c.id}`)),
    onDrop: (c, e) => drop(c.category, inCategory(c.category).findIndex((x) => x.id === c.id) + (half(e) === "above" ? 0 : 1))(e),
  };
  const row = (c: Channel, i: number, list: Channel[]) => (
    <ChannelRow key={c.id} acts={acts} c={c} open={c.id === open} unread={unread(c)} mentions={mentions(c)} isAdmin={isAdmin} over={(["above", "below"] as const).find((side) => over === `${side} ${c.id}`)} first={i === 0} last={i === list.length - 1} categories={categories} canAgent={!!onAgent} canDelete={c.id !== welcome} />
  );
  const top = inCategory(null);
  return (
    <Sidebar
      label="Channels"
      nav={isAdmin && <GooeyPlus label="Add" actions={[{ icon: HashtagIcon, label: "Channel", onSelect: () => onNew(null) }, { icon: FolderAddIcon, label: "Category", onSelect: onNewCategory }]} />}
      foot={
        me && (
          <Menu label="You" side="top" width="trigger" trigger={<SidebarAccount name={me.name ?? "You"} detail={RANK_WORDS[rank]} image={me.image} />}>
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
      <div className="channel-top" onDragOver={overEnd(top)} onDrop={drop(null, top.length)}>
        {top.map((c, i) => row(c, i, top))}
      </div>
      {categories.map((cat, ci) => {
        const list = inCategory(cat.id);
        // Folded, it still shows what has something new, and the open one.
        const folded = list.map((c, i) => (c.id === open || unread(c) || mentions(c) > 0) && row(c, i, list));
        return (
          <div key={cat.id} onDragOver={overEnd(list)} onDrop={drop(cat.id, list.length)}>
            <SidebarSection
              label={cat.name}
              folded={folded}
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

/** What the channels' rows call, each with its channel. */
type RowActs = {
  onOpen: (c: Channel) => void;
  onEdit: (c: Channel) => void;
  onAgent?: (channel: string) => void;
  onDelete: (c: Channel) => void;
  /** So many places up or down in its list. */
  onMove: (c: Channel, by: number) => void;
  onMoveTo: (c: Channel, category: string | null) => void;
  /** It is being dragged, or none is any more. */
  onDrag: (c?: Channel) => void;
  onDragOver: (c: Channel, e: DragEvent) => void;
  onDrop: (c: Channel, e: DragEvent) => void;
};

/** A channel in the sidebar. With its menu it is slow to draw, so the others aren't drawn again with every message that comes to one: `acts` holds what to call by then. */
const ChannelRow = memo(function ChannelRow({ acts, c, open, unread, mentions, isAdmin, over, first, last, categories, canAgent, canDelete }: { acts: RefObject<RowActs>; c: Channel; open: boolean; unread: boolean; mentions: number; isAdmin: boolean; /** Where a drop beside it goes, while something is dragged over it. */ over?: "above" | "below"; first: boolean; last: boolean; categories: Category[]; canAgent: boolean; canDelete: boolean }) {
  return (
    <div
      className="channel-row"
      data-unread={unread || undefined}
      data-over={over}
      draggable={isAdmin}
      onDragStart={(e) => (acts.current.onDrag(c), e.dataTransfer.setData("text/plain", c.id), (e.dataTransfer.effectAllowed = "move"))}
      onDragEnd={() => acts.current.onDrag()}
      onDragOver={(e) => acts.current.onDragOver(c, e)}
      onDrop={(e) => acts.current.onDrop(c, e)}
    >
      <SidebarItem
        selected={open}
        note={mentions ? <span className="mention-count" role="img" aria-label={mentions === 1 ? "1 mention" : `${mentions} mentions`}>{mentions}</span> : undefined}
        onClick={() => acts.current.onOpen(c)}
        end={
          isAdmin && (
            <Menu label={`#${c.name}`} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
              <Item icon={PencilEdit02Icon} onSelect={() => acts.current.onEdit(c)}>
                Edit channel
              </Item>
              {canAgent && (
                <Item icon={BotIcon} onSelect={() => acts.current.onAgent?.(c.id)}>
                  Add an agent
                </Item>
              )}
              <Item icon={ArrowUp01Icon} disabled={first} onSelect={() => acts.current.onMove(c, -1)}>
                Move up
              </Item>
              <Item icon={ArrowDown01Icon} disabled={last} onSelect={() => acts.current.onMove(c, 1)}>
                Move down
              </Item>
              {categories.length > 0 && (
                <Sub icon={FolderAddIcon} label="Move to">
                  {c.category !== null && <Item onSelect={() => acts.current.onMoveTo(c, null)}>No category</Item>}
                  {categories
                    .filter((x) => x.id !== c.category)
                    .map((x) => (
                      <Item key={x.id} onSelect={() => acts.current.onMoveTo(c, x.id)}>
                        {x.name}
                      </Item>
                    ))}
                </Sub>
              )}
              {canDelete && (
                <>
                  <Line />
                  <Item icon={Delete02Icon} danger onSelect={() => acts.current.onDelete(c)}>
                    Delete channel
                  </Item>
                </>
              )}
            </Menu>
          )
        }
      >
        <span className="channel-name">
          <span className="hash" aria-hidden>
            #
          </span>
          {c.name}
          {c.forum && <small>forum</small>}
          {unread && <span className="sr-only">, unread</span>}
        </span>
      </SidebarItem>
    </div>
  );
});
