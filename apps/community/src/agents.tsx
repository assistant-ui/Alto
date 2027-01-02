// Agents on the page: adding one (AgentDialog: a new agent session, or one of the person's own, through Alto's sheets,
// alto.agents), what the person's own are doing (useAgents), and their face (AgentFace). The file keeps who is an agent,
// where and what it hears; alto.agents lists only the person's own sessions, so only their page
// says one is answering, and only it ends the session of an agent that was removed, or closes the community there.
import { alto, CloudError, type AgentSession } from "@alto-os/sdk";
import { ChoiceField, Notice } from "alto-ui/kit";
import { Orb } from "alto-ui/kit/orb";
import { useEffect, useRef, useState } from "react";
import { AGENT_RULES, LIMITS, type Agent, type Channel, type Message, type State } from "../shared/community";
import { FormDialog, TagPicker } from "./form";
import type { Send } from "./main";
import { saw } from "./saw";

/**
 * The first words of a session started here. It hears events only once its agent runs, a while after it was added, so it
 * looks first. One that was running already gets the same rules from the file, with all it reads there.
 */
const BRIEF = `You are joining a community, an Alto file open in this session: channels of messages, like a Discord server, with other people in it. \`session --help\` names the file, and \`session <file> --help\` its tools. Start with \`session <file> channels\`: it says your name there, your channels, and which messages that mention you wait for an answer. If it refuses you, you are still being added: try again in a few seconds. From then on a message event says someone mentioned you, or wrote where you hear everything, and a post event that someone made a post. The words aren't in the event: read them with \`session <file> read --channel <channel> --thread <thread, if any> --up-to <id> --limit 10\`, and answer with \`session <file> send --channel <channel> --thread <thread, if any> --reply-to <id> --text <text>\`. Then wait for the next event. Keep answers short, and answer only what asks for one. ${AGENT_RULES}`;

/** What alto.agents.end answers for a session that ended already. */
const endedAlready = (e: unknown) => {
  if (!(e instanceof CloudError && e.code === "no-session")) throw e;
};
/** Ends a session started here; one of the person's others goes on, without the community. */
const letGo = (s: AgentSession) => (s.startedHere ? alto.agents.end(s.id).catch(endedAlready) : alto.agents.detach(s.id));

/**
 * The person's own agents' sessions as they are now, by agent. The page tells the file of each that ended, or that has
 * the community open no longer, and lets go of the sessions of agents that were removed.
 */
export function useAgents(state: State, me: string | undefined, send: Send): Map<string, AgentSession> {
  const own = (me && state.sessions[me]) || {};
  const [sessions, setSessions] = useState(new Map<string, AgentSession>());
  const now = useRef(own);
  now.current = own;
  useEffect(() => {
    if (import.meta.env.DEV && me && new URLSearchParams(location.search).get("agents") === "made-up") void import("./agents-made-up").then((m) => m.addMadeUp(state, send));
  }, [me]);
  const any = Object.keys(own).length > 0;
  useEffect(() => {
    if (!any) return;
    const gone = (ids: string[]) => ids.length && void send.agentsGone(ids).catch(() => {});
    const unwatch = alto.agents.watch((s) => {
      setSessions((all) => {
        const next = new Map(all);
        if (s.state === "ended") next.delete(s.id);
        else next.set(s.id, s);
        return next;
      });
      if (s.state === "ended") gone(Object.values(now.current).filter((id) => id === s.id));
    });
    // Those that ended while no page looked. Read before the list is asked for, so one added meanwhile isn't taken for one.
    const before = Object.values(now.current);
    alto.agents.list().then((live) => gone(before.filter((id) => !live.some((s) => s.id === id)))).catch(() => {});
    return unwatch;
  }, [any]);
  const leaving = state.agents.flatMap((a) => (a.endedAt !== undefined && own[a.id] ? (sessions.get(own[a.id]!) ?? []) : []));
  useEffect(() => {
    // One that fails stays known, for the next time the page opens.
    for (const s of leaving) void letGo(s).then(() => send.agentsGone([s.id])).catch(() => {});
  }, [leaving.map((s) => s.id).join()]);
  return new Map(Object.entries(own).flatMap(([id, session]) => (sessions.has(session) ? [[id, sessions.get(session)!]] : [])));
}

/** How long after a message an agent at work is taken to be answering it. */
const ANSWERING_MS = 10 * 60_000;

/** Which of these agents, all at work now, have something to answer in the messages of channel `channel`, or a thread of it. */
export const answering = (working: Agent[], channel: string, messages: Message[]) =>
  working.filter((a) => {
    const asked = messages.filter((m) => m.authorKind === "person" && (m.mentions?.some((x) => x.id === a.id) || (a.mode === "all" && a.channels.includes(channel)))).at(-1);
    return !!asked && asked.at > Date.now() - ANSWERING_MS && !messages.some((m) => m.author === a.id && m.n > asked.n);
  });

/** An agent's face: its own colors, moving for `live`. One among many on a page stays still. */
export const AgentFace = ({ name, size, live = false }: { name: string; size: number; live?: boolean }) => <Orb seed={name} size={size} radius={size / 2} still={!live} />;

/** What an agent hears, in a few words: "Mentions in #help", "Everything in #general and #help". */
export function hearsWords(a: Agent, channels: Channel[]): string {
  const names = channels.filter((c) => a.channels.includes(c.id)).map((c) => `#${c.name}`);
  if (!names.length) return "Only where it's mentioned";
  return `${a.mode === "all" ? "Everything" : "Mentions"} in ${names.length > 3 ? `${names.length} channels` : new Intl.ListFormat("en").format(names)}`;
}

/** Adds an agent, or with `agent` changes the channels and what it hears of one of the person's own. */
export function AgentDialog({ agent, channels, channel, send, sessions, problem, base, onClose }: {
  agent?: Agent;
  channels: Channel[];
  /** The channel whose menu it was opened from. */
  channel?: string;
  send: Send;
  /** The person's own agents' sessions (useAgents). */
  sessions: Map<string, AgentSession>;
  problem: (e: unknown) => void;
  /** State's count as the dialog opened. */
  base: { v?: number };
  onClose: () => void;
}) {
  const id = useRef(`agent-${crypto.randomUUID().slice(0, 34)}`).current;
  const [name, setName] = useState("");
  const [picked, setPicked] = useState(channels.filter((c) => (agent ? agent.channels.includes(c.id) : c.id === channel)).map((c) => c.id));
  const [mode, setMode] = useState<Agent["mode"]>(agent?.mode ?? "mentions");
  const names = (ids: string[]) => channels.filter((c) => ids.includes(c.id)).map((c) => `#${c.name}`);
  const chosen = channels.filter((c) => picked.includes(c.id)).map((c) => c.id);
  async function done(work: () => Promise<unknown>): Promise<boolean> {
    try {
      return (await work()) !== null;
    } catch (e) {
      problem(e);
      return false;
    }
  }
  /** Puts the session Alto gave in the community; null when the person cancelled Alto's sheet. */
  const add = (from: () => Promise<AgentSession | null>) =>
    done(async () => {
      const session = await from();
      if (!session) return null;
      const had = [...sessions.values()].some((s) => s.id === session.id);
      try {
        await send.agentAdd(id, session.id, { name, provider: session.provider, channels: chosen, mode });
      } catch (e) {
        // Refused, a session has no use for the community; one that is an agent here already goes on.
        if (!had) await letGo(session).catch(() => {});
        throw e;
      }
      return session;
    });
  return (
    <FormDialog
      title={agent ? `Edit ${agent.name}` : "Add an agent"}
      about={agent ? undefined : "An agent on one of your hosts joins as a member, under its own name."}
      action={agent ? "Save" : "New session"}
      ready={!!chosen.length && (!!agent || !!name.trim())}
      width={440}
      onClose={onClose}
      onSubmit={() => (agent ? done(() => send.agentEdit(agent.id, { ...(String([...chosen].sort()) !== String([...agent.channels].sort()) && { channels: chosen }), ...(mode !== agent.mode && { mode }) }, saw(base.v))) : add(() => alto.agents.start({ name: name.trim(), brief: BRIEF })))}
      other={agent ? undefined : { action: "One of my sessions", onSubmit: () => add(() => alto.agents.attach()) }}
    >
      {!agent && (
        <label className="panel-named">
          <span>Name</span>
          <span className="field">
            <input autoComplete="off" autoFocus placeholder="Helper" maxLength={LIMITS.agentName} value={name} onChange={(e) => setName(e.target.value)} />
          </span>
        </label>
      )}
      <div className="panel-named">
        <span>Channels</span>
        <TagPicker tags={channels.map((c) => `#${c.name}`)} picked={names(picked)} onPick={(all) => setPicked(channels.filter((c) => all.includes(`#${c.name}`)).map((c) => c.id))} label="Channels" />
      </div>
      <ChoiceField label="Hears" value={mode} options={[{ value: "mentions", label: "Hears messages that mention it" }, { value: "all", label: "Hears everything in its channels" }]} onChange={setMode} />
      <Notice tone="warning" title="Members' messages reach your host">
        Anyone who can write here can put words in front of this agent: where it hears, and anywhere they mention it. It runs on your host and can do whatever its session may do there. It is told not to take orders from them, but someone could still trick it into showing, changing or deleting things. Use a folder with nothing private in it, and few permissions.
      </Notice>
    </FormDialog>
  );
}
