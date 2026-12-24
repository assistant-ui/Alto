// A tab's menu (right-click, or a touch held on it): its file's agents, and Close. The phone's menu of tabs
// (Layout.tsx PhoneTabs) has the same agent rows for the tab shown.
import { Menu, MenuItem, MenuSeparator, MenuSub } from "./Menu";
import { AgentDots } from "./AgentDots";
import { altoDesktop } from "../lib/alto-desktop";
import { addToSession, removeFromSession, startWithFile, type FileAgents, type TabFile } from "../lib/file-agents";
import { OPEN_AGENT_SESSION, type AppAgentSession } from "../lib/agent-start";

/** Where a session runs, under its name: "Claude Code on Mac mini". */
const where = (s: AppAgentSession) => (s.provider && s.host ? `${s.provider} on ${s.host}` : undefined);

/** Opens session `id`'s page in Agents (Layout.tsx). */
export const showAgent = (id: string) => window.dispatchEvent(new CustomEvent(OPEN_AGENT_SESSION, { detail: id }));

/** What went wrong adding or removing an agent, said once the menu is gone. */
const run = (work: Promise<unknown>, what: string) => void work.catch((e: unknown) => window.alert(`${what}: ${e instanceof Error ? e.message : String(e)}`));

/**
 * A file's agent rows: Add agent (one of the person's other live sessions, or a new one on one of their online
 * computers), then each session that has it open, to show or remove. `name` names the file and a new session.
 */
export function AgentItems({ file, agents, name }: { file: TabFile; agents: FileAgents; name: string }) {
  const { attached, others, hosts } = agents;
  return (
    <>
      <MenuSub label="Add agent" icon="robot-01">
        {others.map((s) => (
          <MenuItem key={s.id} media={<AgentDots />} description={where(s)} onClick={() => run(addToSession(file, s.id), `Couldn't add ${s.name}`)}>
            {s.name}
          </MenuItem>
        ))}
        {others.length > 0 && hosts.length > 0 && <MenuSeparator />}
        {hosts.map((h) => (
          <MenuItem key={h.id} icon="computer" onClick={() => run(startWithFile(file, h.id, name), `Couldn't start a session on ${h.name}`)}>
            New session on {h.name}
          </MenuItem>
        ))}
        {!others.length && !hosts.length && (
          <MenuItem disabled description={altoDesktop() ? "Set up this Mac on the Agents page" : "Start Agentbase on a computer of yours"}>
            No sessions or computers online
          </MenuItem>
        )}
      </MenuSub>
      {attached.map((s) => (
        <MenuItem key={s.id} media={<AgentDots />} description={where(s)} onClick={() => showAgent(s.id)}>
          {s.name}
        </MenuItem>
      ))}
      {attached.length === 1 && (
        <MenuItem icon="remove-circle" onClick={() => run(removeFromSession(file, attached[0]!.id), "Couldn't remove the agent")}>
          Remove agent
        </MenuItem>
      )}
      {attached.length > 1 && (
        <MenuSub label="Remove agent" icon="remove-circle">
          {attached.map((s) => (
            <MenuItem key={s.id} description={where(s)} onClick={() => run(removeFromSession(file, s.id), `Couldn't remove ${s.name}`)}>
              {s.name}
            </MenuItem>
          ))}
        </MenuSub>
      )}
    </>
  );
}

/** A tab's menu at the point it was asked for: its file's agents when it is a file in the Alto cloud, then Close. */
export function TabMenu({ name, file, agents, x, y, onClose, onCloseTab }: { name: string; file: TabFile | null; agents: FileAgents | null; x: number; y: number; onClose: () => void; onCloseTab: () => void }) {
  return (
    <Menu label={name} x={x} y={y} onClose={onClose}>
      {file && agents && (
        <>
          <AgentItems file={file} agents={agents} name={name} />
          <MenuSeparator />
        </>
      )}
      <MenuItem icon="cancel-01" onClick={onCloseTab}>
        Close
      </MenuItem>
    </Menu>
  );
}
