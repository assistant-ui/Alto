import { LinkSquare02Icon, MoreHorizontalIcon, PencilEdit02Icon, UserBlock01Icon, UserRemove01Icon, UserStar01Icon } from "@hugeicons/core-free-icons";
import type { AgentSession } from "@alto-os/sdk";
import { Avatar, IconButton, Item, Menu } from "alto-ui/kit";
import type { Agent, Channel, Member, Rank } from "../shared/community";
import { AgentFace, hearsWords } from "./agents";

export const rankOf = (m?: Member): Rank => (m?.role === "owner" ? "owner" : m?.role === "editor" ? (m.admin ? "admin" : "member") : "guest");

export const RANK_WORDS: Record<Rank, string> = { owner: "Owner", admin: "Admin", member: "Member", guest: "Guest" };

/**
 * The right panel: who is in the community, as Owner, Admins, Members, Agents and Guests, a dot on those who have it open
 * now, and the agents that left. The owner makes and unmakes admins and removes anyone; an admin removes members and
 * guests. Who added an agent changes it and opens its session; they and the owner remove it.
 */
export function MemberList({ members, agents, sessions, channels, nameOf, onEditAgent, onRemoveAgent, onShowAgent, here, me, rank, onAdmin, onRemove }: { members: Member[]; agents: Agent[]; sessions: Map<string, AgentSession>; channels: Channel[]; nameOf: (id: string) => string; onEditAgent: (a: Agent) => void; onRemoveAgent: (a: Agent) => void; onShowAgent: (id: string) => void; here: string[]; me?: string; rank: Rank; onAdmin: (m: Member, on: boolean) => void; onRemove: (m: Member) => void }) {
  const isOwner = rank === "owner";
  const removes = (m: Member) => m.role !== "owner" && (isOwner || (rank === "admin" && !m.admin));
  const all = members.filter((m) => m.role).sort((a, b) => Number(here.includes(b.id)) - Number(here.includes(a.id)));
  const live = agents.filter((a) => a.endedAt === undefined);
  const left = agents.filter((a) => a.endedAt !== undefined).sort((a, b) => b.endedAt! - a.endedAt!);
  const agentRow = (a: Agent) => {
    const mine = a.by === me;
    const session = sessions.get(a.id);
    const on = a.endedAt === undefined;
    return (
      <li key={a.id} className="member is-agent">
        <span className="member-face">
          <AgentFace name={a.name} size={28} live={on} />
        </span>
        <span className="member-name">
          {a.name}
          <small>{`${mine ? "Your" : `${nameOf(a.by)}'s`} agent`}</small>
          {on && <small>{session?.state === "error" ? "Stopped on its host" : session?.state === "offline" ? "Its host is offline" : hearsWords(a, channels)}</small>}
        </span>
        {on && (rank === "owner" || (mine && rank !== "guest")) && (
          <Menu label={a.name} align="end" trigger={<IconButton icon={MoreHorizontalIcon} label="More" size={16} />}>
            {session && (
              <Item icon={LinkSquare02Icon} onSelect={() => onShowAgent(a.id)}>
                Open its session
              </Item>
            )}
            {mine && rank !== "member" && (
              <Item icon={PencilEdit02Icon} onSelect={() => onEditAgent(a)}>
                Channels and hearing
              </Item>
            )}
            <Item icon={UserBlock01Icon} danger onSelect={() => onRemoveAgent(a)}>
              Remove from community
            </Item>
          </Menu>
        )}
      </li>
    );
  };
  const agentGroup = (label: string, list: Agent[]) =>
    list.length > 0 && (
      <section key={label} className="member-group" aria-label={label}>
        <h3>{`${label} · ${list.length}`}</h3>
        <ul>{list.map(agentRow)}</ul>
      </section>
    );
  const groups: [string, Member[]][] = [
    ["Owner", all.filter((m) => m.role === "owner")],
    ["Admins", all.filter((m) => m.role === "editor" && m.admin)],
    ["Members", all.filter((m) => m.role === "editor" && !m.admin)],
    ["Agents", []],
    ["Guests", all.filter((m) => m.role === "viewer")],
  ];
  return (
    <div className="members">
      {groups.map(
        ([label, list]) =>
          label === "Agents" ? agentGroup(label, live) : list.length > 0 && (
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
      {agentGroup("Left", left)}
    </div>
  );
}
