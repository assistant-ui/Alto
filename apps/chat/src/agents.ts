// Experimental, and off: the agents on the person's own computers, to read and write to from Chat. Alto's shell gives
// Chat, as the person's assistant, their computers and a line to one, on which Statewire Query answers "agents"
// (what can be started there), "threads" (the conversations there) and "thread": one of them by its id, a document that grows as the agent writes.
// Starting one, writing to it and stopping it are calls to the shell, which signs, for Alto's own Chat alone:
// Chat never signs, and never confirms anything itself. Alto gives it only where it is switched on (agents-alto.ts), and for
// everybody else nothing here shows. On the dev server a page whose address asks for it (?agents=made-up) has a made-up one (agents-made-up.ts).
//
// A transcript can hold words a stranger wrote (a web page the agent read, a file, a tool's output). So what is read here
// is drawn from a closed set of elements (transcript.tsx): no HTML and no picture, and a link only opens by a press. And it stays in
// this page: none of it goes to Chat's file or backend, into a model's prompt, a title, or what Alto shares as selected.
import { agentWait, waitWords, type AgentWait } from "../../../packages/protocol/src/agent-wait";
import type { ExperimentalHost, HostAgent } from "../../../packages/sdk/src/experimental-hosts";
import type { MessageTree } from "@assistant-ui/trajectory/react/tree";
import { change, keep, kept } from "alto-ui/kept";
import { onPageBack } from "alto-ui/on-page-away";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

/** One answer from the model, one thing a person wrote, or one thing the agent's program put in: what is in it comes as a finished tree, for transcript.tsx to draw. Nothing lasting goes by its id: an answer that grows has one, and the finished one that takes its place another. */
export type Message = MessageTree;

/** A computer of the person's, by an id Alto made for this app. */
export type Host = ExperimentalHost;
export type Agent = HostAgent;
export type Model = NonNullable<Agent["models"]>[number];
/** A conversation in a computer's list, the newest first. */
export interface ThreadHead {
  id: string;
  title?: string;
  harness: string;
  status: Thread["status"];
  /** With "waiting": it waits at a usage limit, until then. Without: it waits for the person. */
  waitsUntil?: string;
  waits?: AgentWait;
  /** When something last changed in it, ISO 8601; none where the computer doesn't say. */
  at?: string;
}
export interface Thread {
  id: string;
  title?: string;
  harness: string;
  model?: string;
  effort?: string;
  status: "idle" | "running" | "waiting" | "ended";
  /** With "waiting": it waits at a usage limit, until then. Without: it waits for the person. */
  waitsUntil?: string;
  waits?: AgentWait;
  /** A stop was asked for, and the agent hasn't confirmed it yet. */
  interrupting?: true;
  /** What the person sent that the agent hasn't read yet, the oldest first: each leaves here in the step in which it stands among the messages. */
  queued: Sent[];
  /** What it takes now: the box is there for `send`, Stop for `interrupt`, and its model and effort change for `model`. */
  can: { send: boolean; interrupt: boolean; answer: boolean; model: boolean };
  /** How it runs, chosen in Alto's own window as it starts. */
  mode: "acts on its own" | "asks first";
  messages: Message[];
  /** Which version of the tree its messages are in; none from a host whose program is too old to send any. */
  tree?: number;
  /** Its beginning can't be read there, or is further up than the computer keeps: its first message here isn't the first. */
  incomplete?: true;
  /** Messages that aren't here but on the computer, each by the one they stand before. */
  older?: Older[];
}
/** Chat reads the host directly, so check its answer here too. */
export function threadWait(host: Host, thread: ThreadHead): string | undefined {
  if (thread.status === "ended") return;
  const wait = agentWait(thread.waits);
  if (wait) return waitWords(host.name, thread.harness === "codex" ? "Codex" : "Claude Code", wait);
}

export interface Older {
  /** The id of the message right after them. */
  before: string;
  count: number;
  loading: boolean;
  /** Asks for the newest of them. */
  load(): void;
}
/**
 * A query's answer as it is now: what @statewire/query's useStatewireQuery(client, name, …) gives, so that hook takes
 * the place of the two below as it is. offline: the line to the computer is away, and `data` is what was read last.
 * ended: Chat may read it no more, and `data` is gone; `message` says why in Alto's own words (somebody else signed in,
 * another app is the assistant now, the computer sent more than Alto passes on), which is what the person is told.
 */
export type Answer<Data> = { status: "loading"; data?: undefined; message?: undefined; /** It was asked a while ago, and nobody answers there. */ silent?: true } | { status: "live" | "offline"; data: Data; message?: undefined } | { status: "ended"; data?: undefined; reason: string; message?: string };
export type Watched = Answer<Thread>;

/** What the person wrote, under an id of Chat's own, which the message keeps on the computer: so what stands at once is replaced in its place. Only their words: nothing of Chat's own goes along. */
export interface Sent {
  id: string;
  text: string;
}
/** Why a call failed, as the `code` of its error. "cancelled": the person closed Alto's window, and nothing is said. */
export type AgentError = "cancelled" | "offline" | "not-paired" | "signed-out" | "no-agent" | "ended" | "too-long" | "too-many-wait" | "late" | "no-access";

/** Where they come from. A query tells now and at every change, until what it gives back is called. */
export interface Source {
  hosts(tell: (hosts: Host[]) => void): () => void;
  /** `asking`: the agents there are being asked and none has answered yet, which takes some seconds the first time. */
  agents(host: string, tell: (now: Answer<{ agents: Agent[]; asking?: true }>) => void): () => void;
  /** The conversations of the agents on `host`, the newest first. */
  threads(host: string, tell: (now: Answer<{ threads: ThreadHead[] }>) => void): () => void;
  /** One of them. */
  thread(host: string, id: string, tell: (now: Watched) => void): () => void;
  /** Alto asks the person in its own window, then the agent starts with their first message: the conversation's id. */
  start(host: string, how: { harness: string; model?: string; effort?: string; message: Sent }): Promise<{ thread: string }>;
  /** Done once the computer has it; the agent may read it only after its turn. */
  send(host: string, thread: string, message: Sent): Promise<void>;
  /** Stops the turn that runs: the answer it cut says so. */
  interrupt(host: string, thread: string): Promise<void>;
  /** Alto asks the person in its own window, then an agent goes on in a conversation that ended at `ended` (its `at` in the list), with their next message: the conversation's id. A source without it can't. */
  resume?(host: string, thread: string, ended: string, how: { message: Sent }): Promise<{ thread: string }>;
  /** Takes an ended conversation out of Chat, on all devices: it stays on the computer. A source without it can't. */
  hide?(host: string, thread: string): Promise<void>;
  /** Another model or effort for a conversation that runs, from its next turn on. */
  set(host: string, thread: string, to: { model?: string; effort?: string }): Promise<void>;
}

const source: Promise<Source> | undefined =
  import.meta.env.DEV && new URLSearchParams(location.search).get("agents") === "made-up"
    ? import("./agents-made-up").then((m) => m.madeUp)
    : window.parent !== window
      ? import("./agents-alto").then((m) => m.fromAlto)
      : undefined;

/** A query of the source, as it is now. */
function useAnswer<Data>(ask: (source: Source, tell: (now: Answer<Data>) => void) => () => void, key: string): Answer<Data> {
  const [now, setNow] = useState<Answer<Data>>({ status: "loading" });
  /** Asked anew as the person looks again (askRefusedAgain), where nobody answered. */
  const [again, setAgain] = useState(0);
  const silent = now.status === "loading" && now.silent;
  useEffect(() => {
    if (!silent) return;
    const hear = () => setAgain((n) => n + 1);
    againHeard.add(hear);
    return () => void againHeard.delete(hear);
  }, [silent]);
  useEffect(() => {
    let end: (() => void) | undefined;
    let gone = false;
    setNow({ status: "loading" });
    void source?.then((s) => !gone && (end = ask(s, setNow)));
    return () => ((gone = true), end?.());
  }, [key, again]);
  return now;
}

/** The person's computers; none while this is off, or before they are known: then nothing of it shows. */
export function useHosts(): Host[] {
  const [hosts, setHosts] = useState<Host[]>([]);
  useEffect(() => {
    let end: (() => void) | undefined;
    let gone = false;
    void source?.then((s) => !gone && (end = s.hosts((hosts) => ((onlineNow = new Set(hosts.flatMap((h) => (h.online ? [h.id] : [])))), setHosts(hosts)))));
    return () => ((gone = true), end?.());
  }, []);
  return hosts;
}
/** What can be started on a computer: as it answers, until then as Alto kept it, else as it answered last time in this browser. None while neither is there, or, with Alto's words for it, where Chat may not ask. */
export function useAgents(on?: Host): { all?: Agent[]; refused?: string; /** Nobody answers there: what is known of it is from before. */ silent?: true } {
  const host = on?.id;
  const now = useAnswer<{ agents: Agent[]; asking?: true }>((s, tell) => (host ? s.agents(host, tell) : () => {}), host ?? "");
  const { data, status, message } = now;
  const code = now.status === "ended" ? now.reason : undefined;
  const known = data && !(data.asking && !data.agents.length) ? data.agents : undefined;
  useEffect(() => void (host && known && keep(`agents:${host}`, known)), [known, host]);
  useEffect(() => void (host && (code !== undefined ? refuse(host, { code, message: message ?? "" }) : data && refuse(host))), [code, !!data, message, host]);
  // Without a computer there is nothing to ask.
  if (!host) return {};
  return status === "ended" ? { refused: message ?? "" } : { ...(now.status === "loading" && now.silent && { silent: true as const }), all: known ?? on?.agents ?? kept<Agent[]>(`agents:${host}`) };
}
/** Who reads a conversation now, by its computer and id: the list and the open one share one line to the computer. */
interface Reading {
  hear: Set<(now: Watched) => void>;
  now?: Watched;
  end: () => void;
  /** Ends its line and asks anew, for everybody who hears it. */
  again: () => void;
}
const reading = new Map<string, Reading>();
function readThread(s: Source, host: string, id: string, hear: (now: Watched) => void): () => void {
  const key = `${host} ${id}`;
  let all = reading.get(key);
  if (!all) {
    const ask = () => (made.end = s.thread(host, id, (now) => ((made.now = now), made.hear.forEach((h) => h(now)))));
    const made: Reading = { hear: new Set(), end: () => {}, again: () => (made.end(), (made.now = undefined), ask()) };
    reading.set(key, (all = made));
    ask();
  }
  const mine = all;
  mine.hear.add(hear);
  if (mine.now) hear(mine.now);
  return () => {
    mine.hear.delete(hear);
    if (!mine.hear.size) (mine.end(), reading.delete(key));
  };
}
/** The same for a host's list: Chat's list and an ended conversation that is open, which goes on from the moment the list says it ended. */
const listing = new Map<string, { hear: Set<(now: Answer<{ threads: ThreadHead[] }>) => void>; now?: Answer<{ threads: ThreadHead[] }>; end: () => void }>();
function readThreads(s: Source, host: string, hear: (now: Answer<{ threads: ThreadHead[] }>) => void): () => void {
  const mine = listing.get(host) ?? { hear: new Set(), end: () => {} };
  // One that ended for good is asked anew by whoever comes next: what made it end may be put right since.
  if (!listing.has(host) || mine.now?.status === "ended") {
    mine.end();
    mine.now = undefined;
    listing.set(host, mine);
    mine.end = s.threads(host, (now) => ((mine.now = now), mine.hear.forEach((h) => h(now))));
  }
  mine.hear.add(hear);
  if (mine.now) hear(mine.now);
  return () => {
    mine.hear.delete(hear);
    if (!mine.hear.size) (mine.end(), listing.delete(host));
  };
}
/** Conversation `id` as `host` lists it; none while that isn't known. */
export function useHead(host: string, id: string | undefined): ThreadHead | undefined {
  const now = useAnswer<{ threads: ThreadHead[] }>((s, tell) => (id ? readThreads(s, host, tell) : () => {}), `${host} ${id ?? ""}`);
  return now.data?.threads.find((t) => t.id === id);
}
/** When it ended, as the list says it; none while that isn't known, or it hasn't. */
export function useEnded(host: string, id: string | undefined): string | undefined {
  const head = useHead(host, id);
  return head?.status === "ended" ? head.at : undefined;
}
/** Why one refused: Alto's code for it, which says what kind it is, and its sentence for people. */
export interface Refusal {
  code: string;
  message: string;
}
/**
 * The computers that refused to be asked what they can start (their program is too old, reading isn't allowed there),
 * each with Alto's words for why: kept in this browser, so one known to refuse is grey in the menu before it is picked
 * again. One that answers since is taken off.
 */
let refusals: Record<string, Refusal> = kept<Record<string, Refusal>>("refusals") ?? {};
const refusedHeard = new Set<() => void>();
function refuse(host: string, why?: Refusal) {
  if (refusals[host]?.code === why?.code && refusals[host]?.message === why?.message) return;
  const { [host]: _, ...rest } = refusals;
  refusals = why === undefined ? rest : { ...rest, [host]: why };
  change<Record<string, Refusal>>("refusals", ({ [host]: _, ...others } = {}) => {
    const all = why === undefined ? others : { ...others, [host]: why };
    return Object.keys(all).length ? all : undefined;
  });
  refusedHeard.forEach((hear) => hear());
}
export const useRefused = (): Record<string, Refusal> => useSyncExternalStore((hear) => (refusedHeard.add(hear), () => void refusedHeard.delete(hear)), () => refusals);
/** The computers that are online now, as the list of them said last: only those are asked again. */
let onlineNow = new Set<string>();
/** Those being asked again: one ask at a time for each. */
const asking = new Set<string>();
/** Who else looks again when the person does: the list, for its own lines that ended. */
const againHeard = new Set<() => void>();
// A conversation whose reading ended for good, or that nobody answers for, is read again then, for the open page and the
// list alike: what was wrong may be put right since.
againHeard.add(() => reading.forEach((all) => (all.now?.status === "ended" || (all.now?.status === "loading" && all.now.silent)) && all.again()));
/** How long an ask may go without an answer before it is let go: a computer that doesn't answer is dialed again and again. */
const ASK_MS = 15_000;
/**
 * Looks again, as the menu opens or the person comes back: what made a computer refuse may be put right since. Only
 * what can start there decides whether it refuses (the "agents" query): a conversation that can't be read, such as one
 * too big to pass on, says nothing about the computer.
 */
export function askRefusedAgain() {
  againHeard.forEach((hear) => hear());
  void source?.then((s) => {
    for (const host of Object.keys(refusals)) {
      if (!onlineNow.has(host) || asking.has(host)) continue;
      asking.add(host);
      let done = false;
      let end: (() => void) | undefined;
      const over = () => {
        done = true;
        clearTimeout(late);
        asking.delete(host);
        // Its answer may come before `agents` has given what ends it.
        queueMicrotask(() => end?.());
      };
      const late = setTimeout(() => done || over(), ASK_MS);
      end = s.agents(host, (now) => {
        if (now.status === "loading" || done) return;
        refuse(host, now.status === "ended" ? { code: now.reason, message: now.message ?? "" } : undefined);
        over();
      });
    }
  });
}

/** A conversation on `host`, live. */
export const useThread = (host: string, id: string): Watched => useAnswer<Thread>((s, tell) => readThread(s, host, id, tell), `${host} ${id}`);

/** A row for the list of all conversations: a conversation on a computer. */
export interface Remote {
  host: Host;
  thread: ThreadHead;
}
/**
 * The conversations of the agents on the computers that are online, to stand among the person's own. The list has
 * conversations alone: a computer without one, or one that can't be read, whatever the reason, adds nothing. Each
 * computer is read on its own: one that comes or goes leaves the others' rows as they are.
 */
export function useRemote(hosts: Host[]): Remote[] {
  const [all, setAll] = useState<Record<string, ThreadHead[]>>({});
  const lines = useRef(new Map<string, () => void>()).current;
  /** Those whose list ended for good: read again when the person looks again (askRefusedAgain), so one that can be read since comes back by itself. A single conversation's reader does that itself (readThread). */
  const ended = useRef(new Set<string>()).current;
  const online = hosts.filter((h) => h.online).map((h) => h.id).join(" ");
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const hear = () => ended.size && setAgain((n) => n + 1);
    againHeard.add(hear);
    return () => void againHeard.delete(hear);
  }, []);
  // What made one refuse may be put right while the person was away.
  useEffect(() => onPageBack(askRefusedAgain), []);
  useEffect(() => {
    let gone = false;
    void source?.then((s) => {
      if (gone) return;
      const ids = online.split(" ").filter(Boolean);
      for (const [id, end] of [...lines]) {
        if (ids.includes(id) && !ended.has(id)) continue;
        ended.delete(id);
        end();
        lines.delete(id);
        setAll(({ [id]: _, ...rest }) => rest);
      }
      for (const id of ids) {
        if (lines.has(id)) continue;
        lines.set(
          id,
          readThreads(s, id, (now) => {
            // While it is asked, again too, the rows stay as they were.
            if (now.status === "loading") return;
            // It ended for good. That is this list's: whether the computer can start an agent is not said by it.
            if (now.status === "ended") ended.add(id);
            setAll((all) => ({ ...all, [id]: now.data?.threads ?? [] }));
          }),
        );
      }
    });
    return () => void (gone = true);
  }, [online, again]);
  useEffect(() => () => (lines.forEach((end) => end()), lines.clear()), []);
  return hosts.flatMap((host) => (all[host.id] ?? []).filter((thread) => !(thread.status === "ended" && host.hidden?.includes(thread.id))).map((thread) => ({ host, thread })));
}

/** The calls, each as the person asks for it, and never otherwise: Alto takes Chat's word for that. */
export const agents: Pick<Source, "start" | "send" | "interrupt" | "set"> & Required<Pick<Source, "hide" | "resume">> = {
  hide: async (...how) => (await source!).hide!(...how),
  resume: async (...how) => (await source!).resume!(...how),
  set: async (...how) => (await source!).set(...how),
  start: async (...how) => (await source!).start(...how),
  send: async (...how) => (await source!).send(...how),
  interrupt: async (...how) => (await source!).interrupt(...how),
};

/** What to say when a call failed, or nothing where the person said no themselves. */
export function failed(e: unknown, host: Host): string | undefined {
  const code = (e as { code?: AgentError } | null)?.code;
  if (code === "cancelled") return undefined;
  if (code === "too-long") return "That message is too long for an agent. Send it in parts.";
  if (code === "too-many-wait") return "The agent has 100 messages waiting already. Wait until it has read some.";
  if (code === "late") return "That took too long to reach the agent, so it wasn't handed on. Send it again.";
  if (code === "offline") return `${host.name} is offline. Open Alto on that host, then send it again.`;
  if (code === "signed-out") return `That agent is signed out on ${host.name}. Sign in to it there, then send it again.`;
  if (code === "no-agent") return `That agent or model isn't on ${host.name} any more. Pick another.`;
  if (code === "ended") return "This conversation has ended, so nothing more can be sent to it.";
  if (code === "no-access") return "Chat can't reach your hosts' agents any more.";
  // Any other reason in Alto's own words, which say the way.
  return (code && (e as Error).message) || "Chat couldn't do that. Try again.";
}
