// A tab's menu (right-click, or a touch held on it): its file's agents, and Close.
import { Menu, MenuItem, MenuSeparator, MenuSub } from "../../components/menu";
import { AgentDots } from "../../agents/sessions/agent-dots";
import { appsOn } from "../../../../cloud/agents/sessions/protocol";
import { setUpWords } from "../../platform/desktop/mac-app";
import { addToSession, removeFromSession, startWithFile, type FileAgents, type TabFile } from "../../agents/sessions/file-agents";
import { NotConfirmed } from "../../account/identity/device-key";
import type { AppSummary } from "../../apps/records/model";
import { addBrought, broughtFrom } from "../../apps/records/brought";
import { readsAgain, type AppAgentSession } from "../../agents/sessions/agent-start";
import { shownName } from "../../../../../packages/protocol/src/shown-name";
import { OPEN_AGENT_SESSION } from "../shell-actions";
import { Name } from "../../components/file-name";

/** Where a session runs, under its name: "Claude Code on Mac mini". */
const where = (s: AppAgentSession) => s.problem ?? (s.provider && s.host ? `${s.provider} on ${s.host}` : undefined);

/** Opens session `id`'s page in Agents (Layout listens). */
export const showAgent = (id: string) => window.dispatchEvent(new CustomEvent(OPEN_AGENT_SESSION, { detail: id }));

/** What went wrong adding or removing an agent, said once the menu is gone. */
const run = (work: Promise<unknown>, what: string) => void work.catch((e: unknown) => window.alert(`${what}: ${e instanceof Error ? e.message : String(e)}`));

/** A new session on `h`. Not confirmed here, that computer can ask in place of this one: never a dead end. */
const startOn = async (file: TabFile, h: { id: string; name: string }, name: string) => {
  try {
    await startWithFile(file, h.id, name);
  } catch (e) {
    if (!(e instanceof NotConfirmed)) throw e;
    if (window.confirm(`${e.message} Ask on ${h.name} instead?`)) await startWithFile(file, h.id, name, true);
  }
};

/**
 * A file's agent rows: Add agent (one of the person's other live sessions, or a new one on one of their online
 * computers), then each session that has it open, to show or remove. `name` names the file and a new session.
 */
function AgentItems({ file, agents, name }: { file: TabFile; agents: FileAgents; name: string }) {
  const { attached, others, hosts, offline } = agents;
  const setUp = setUpWords(agents.mayAdd);
  return (
    <>
      <MenuSub label="Add agent" icon="robot-01">
        {others.map((s) => {
          const again = readsAgain(s, shownName(file.app.name, file.app.bundleId));
          return (
            <MenuItem key={s.id} media={<AgentDots />} description={[where(s), again].filter(Boolean).join(". ") || undefined} whole={!!s.problem || !!again} onClick={() => run(addToSession(file, s.id, again), `Couldn't add ${s.name}`)}>
              <Name>{s.name}</Name>
            </MenuItem>
          );
        })}
        {others.length > 0 && hosts.length > 0 && <MenuSeparator />}
        {hosts.map((h) => (
          <MenuItem key={h.id} icon="computer" onClick={() => run(startOn(file, h, name), `Couldn't start a session on ${h.name}`)}>
            New session on {h.name}
          </MenuItem>
        ))}
        {!others.length &&
          !hosts.length &&
          (offline.length ? (
            <MenuItem disabled description={`Turn ${offline.length > 1 ? "one" : "it"} on and open ${appsOn(...offline)} there, and it works again`}>
              {offline.length > 1 ? "None of your hosts is online" : `${offline[0]!.name} is offline`}
            </MenuItem>
          ) : (
            <MenuItem disabled description={setUp}>
              No sessions or hosts online
            </MenuItem>
          ))}
      </MenuSub>
      {attached.map((s) => (
        <MenuItem key={s.id} media={<AgentDots />} description={where(s)} whole={!!s.problem} onClick={() => showAgent(s.id)}>
          <Name>{s.name}</Name>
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
            <MenuItem key={s.id} description={where(s)} whole={!!s.problem} onClick={() => run(removeFromSession(file, s.id), `Couldn't remove ${s.name}`)}>
              <Name>{s.name}</Name>
            </MenuItem>
          ))}
        </MenuSub>
      )}
    </>
  );
}

/** Add, for a tab whose app is only opened, then a line. */
function AddItem({ app }: { app?: AppSummary }) {
  return (
    app && (
      <>
        <MenuItem icon="add-01" description={broughtFrom(app)} onClick={() => run(addBrought(app), `Couldn't add ${app.name}`)}>
          Add to Home
        </MenuItem>
        <MenuSeparator />
      </>
    )
  );
}

/** A tab's menu at the point it was asked for: its file's agents when it is a file in the Alto cloud, then Close. */
export function TabMenu({ name, brought, file, agents, x, y, onClose, onCloseTab }: { name: string; brought?: AppSummary; file: TabFile | null; agents: FileAgents | null; x: number; y: number; onClose: () => void; onCloseTab: () => void }) {
  return (
    <Menu label={name} x={x} y={y} onClose={onClose}>
      <AddItem app={brought} />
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
