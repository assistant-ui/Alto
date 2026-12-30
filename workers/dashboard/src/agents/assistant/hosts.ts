// alto.experimental.hosts, as the shell answers it (runtime/sandbox/messages/capabilities.ts alto:experimental-hosts): the person's
// assistant reads the agents on their own computers. Each ask is a `line` the page names, over the window alone: the shell
// answers only the page of this frame, on its origin, where a port could be handed on to another. Page to shell and back:
//
//   { ask: {} }                    { hosts } now and as they change
//   { ask: { connect, client } }   { open }, then { data } both ways: Statewire frames, on one connection to that computer;
//                                  { read } is how many characters of them the page has read since it last said so
//   { ask: { on, do, … } }         { done }: a start, a going-on, words or a stop for the agent on computer `on` (host-calls.ts), signed here
//                                  and never on a line: a line only reads. In the order the page asked
//   { close }                      ends it, and { closed, ended? } says that Alto did, and why
//
// The app hears an id of its own for each computer, its name, whether it is online and what its agents
// offer, as it said last: never its address, a key or a token.
// A call needs no press of the person's (Simon, Dec 30, 2026: a device paired once is enough, for now): the browser's key
// signs what Alto's own Chat sends, unseen. So all of it rests on which page asks: Chat's own build, by its DID, as the page
// of this frame, on the person's own home file, and no page another app shows. No other app has these calls: one that gets
// them needs the person's press for each.
//
// Alto Cloud checks the same again for reading, and that nothing but reading goes through (workers/cloud/agents/sessions/assistant-line.ts). Losing
// the role ends every one here at once; in other windows and on other devices the cloud does.
import type { InstalledApp } from "../../apps/records/model";
import type { LiveFile } from "../../files/livefile/records";
import type { ExperimentalHost, FromHosts } from "../../../../../packages/sdk/src/experimental-hosts";
import { getLiveFile } from "../../files/livefile/records";
import { loadAccount, onAccountChanged, personNow } from "../../account/session";
import { readRefusal } from "../../platform/cloud/refusal";
import { LINE_CLOSED, sessionIdIn } from "../../../../cloud/agents/sessions/protocol";
import { knownHosts, listHosts, onSessionsChanged } from "../sessions/session-client";
import { sign } from "@statewire/signature";
import { randomId } from "../../../../cloud/b64";
import { deviceKey } from "../../account/identity/device-key";
import { CallError, isCall, notPaired, onHost } from "./host-calls";
import { loadRoles, onRolesChanged } from "../../account/roles-account";
import { assistantRole } from "./assistant";
import { OWN_ASSISTANT } from "../../../../../packages/app-bundle/src/app-roles";

type Host = ExperimentalHost & { old?: true };
type Closed = Extract<FromHosts, { closed: unknown }>;
const closed = (code: string, message: string, ended?: true): Closed => ({ closed: { code, message }, ...(ended && { ended }) });
/** What asking again won't change. */
const FOR_GOOD = new Set(["not-assistant", "not-open-yet", "unavailable", "signed-out", "other-user"]);
const NOT_ASSISTANT = closed("not-assistant", "Only the app you chose as your assistant can read your agents.", true);
/** Alto doesn't show anywhere what an app sent an agent, so only its own Chat may: another needs that first. */
const OWN_CHAT_ONLY = closed("not-open-yet", "For now, only Alto's own Chat can start agents, write to them and stop them.", true);
const NO_HOST = closed("no-host", "This host isn't connected to Alto any more.", true);
const NO_ANSWER = closed("try-again", "Alto can't reach this host right now.");

/** What the page hears for each reason the cloud closes one with. */
const CLOSED: Record<keyof typeof LINE_CLOSED, (host: string) => Closed> = {
  refused: () => closed("refused", "Only reading goes through: this isn't passed on.", true),
  "not-paired": (host) => closed("not-paired", notPaired(host), true),
  "bad-signature": (host) => closed("bad-signature", `${host} couldn't check that this browser asks. Reload Alto, then try again.`, true),
  late: (host) => closed("late", `The clocks of ${host} and this device differ, or the line was slow.`),
  "not-allowed": (host) => closed("not-allowed", `${host} doesn't let a chat app read its agents yet. That is allowed on ${host} itself.`, true),
  ended: () => NOT_ASSISTANT,
  again: () => NO_ANSWER,
  slow: (host) => closed("too-slow", `${host} sent more than this page could read.`),
  "too-big": (host) => closed("too-big", `${host} sent more at once than Alto passes on.`, true),
  offline: (host) => closed("host-offline", `${host} is offline.`),
};
const closedBy = (code: number, host: string): Closed => {
  const why = (Object.keys(LINE_CLOSED) as (keyof typeof LINE_CLOSED)[]).find((w) => LINE_CLOSED[w] === code);
  return why ? CLOSED[why](host) : NO_ANSWER;
};

/** The person's computers, as the cloud has them for `app`. */
async function hostsFor(app: string, as: string): Promise<Host[] | Closed> {
  const res = await fetch(`/api/cloud/agents/assistant?${new URLSearchParams({ app, as })}`, { credentials: "same-origin", cache: "no-store" });
  const body = (await res.json().catch(() => null)) as { hosts?: Host[] } | null;
  if (res.ok && body?.hosts) return body.hosts;
  const { code, message } = readRefusal(res.status, body, "try-again");
  return closed(code, message, FOR_GOOD.has(code) || undefined);
}

/** Each open ask's look at who is signed in now. */
const lookers = new Set<() => void>();
onAccountChanged(() => [...lookers].forEach((look) => look()));

/** The most asks one page has at once. */
const LINES_MAX = 32;

/** A call's turn among its frame's: it begins once `before` is done, and says with `went` that the next may. */
interface Turn {
  before: Promise<void>;
  went: () => void;
}

/** All of one frame's asks: `hear` takes a message of its page's, `end` ends them all. */
export function frameHosts(app: InstalledApp, file: LiveFile | undefined, post: (m: Record<string, unknown>) => void): { hear(data: Record<string, unknown>): void; end(): void } {
  const lines = new Map<string, ReturnType<typeof serveHosts>>();
  let last = Promise.resolve();
  const next = (): Turn => {
    const before = last;
    let went = () => {};
    last = new Promise((done) => (went = done));
    return { before, went };
  };
  return {
    hear({ line, ask, data, read, close }) {
      if (typeof line !== "string") return;
      const had = lines.get(line);
      if (had) return had.hear({ data, read, close } as Partial<Record<"data" | "read" | "close", unknown>>);
      if (!ask || typeof ask !== "object") return;
      const answer = (m: FromHosts) => post({ type: "alto:experimental-hosts", line, ...m });
      if (lines.size >= LINES_MAX) return answer(closed("too-many", "This page has too many connections open already."));
      lines.set(line, serveHosts(answer, app, file, ask, isCall(ask) ? next() : undefined, () => lines.delete(line)));
    },
    end: () => [...lines.values()].forEach((l) => l.end()),
  };
}

/**
 * Answers one ask. `file`: what the frame runs, the person's own home file of the app: in one somebody shared, what is
 * read would be given away.
 */
function serveHosts(answer: (m: FromHosts) => void, app: InstalledApp, file: LiveFile | undefined, asked: { connect?: unknown; client?: unknown; on?: unknown }, turn: Turn | undefined, gone: () => void): { hear(m: Partial<Record<"data" | "read" | "close", unknown>>): void; end(): void } {
  const did = app.bundleId;
  let over = false;
  let socket: WebSocket | undefined;
  const stop = new AbortController();
  const offs: (() => void)[] = [() => stop.abort()];
  const say = (m: FromHosts) => void (over || answer(m));
  const end = (why?: Closed) => {
    if (over) return;
    if (why) say(why);
    over = true;
    for (const off of offs) off();
    socket?.close();
    turn?.went();
    gone();
  };
  // As the account says another holds it; a moment in which it can't be read ends nothing, as the cloud decides too.
  offs.push(onRolesChanged(() => void assistantRole.holds(did, false).then((holds) => holds === false && end(NOT_ASSISTANT))));
  let user: string | null | undefined;
  // One that hasn't read who it is for yet reads it then.
  const look = () => void (user !== undefined && personNow() !== user && end(closed("signed-out", "Who is signed in changed.", true)));
  lookers.add(look);
  offs.push(() => void lookers.delete(look));
  const send = (text: string) => void (socket?.readyState === WebSocket.OPEN && socket.send(text));
  const hear = ({ data, read, close }: Partial<Record<"data" | "read" | "close", unknown>>) => {
    if (close) end();
    else if (typeof data === "string") send(data);
    else if (Number.isSafeInteger(read)) send(JSON.stringify({ read }));
  };

  const run = async () => {
    const home = file && (await getLiveFile(file.id));
    if ((await loadAccount()).status !== "signed-in") return end(closed("signed-out", "Sign in to Alto first.", true));
    user = personNow();
    if (!user || !home?.home || (home.of && home.of !== user)) return end(closed("forbidden", "Only the assistant's own file can read your agents.", true));
    // Off for nearly everybody, which costs no request of its own: every Chat asks.
    const roles = await loadRoles();
    if (roles && !roles.hosts) return end(closed("unavailable", "This isn't switched on.", true));
    // A call goes by what this page knows, with no request before it: as another app is picked, on another device too, the
    // cloud ends the lines a page reads by, and the role is read again (below).
    const holds = await assistantRole.holds(did, !isCall(asked));
    if (!holds) return end(holds === undefined ? NO_ANSWER : NOT_ASSISTANT);
    if (isCall(asked) && did !== OWN_ASSISTANT) return end(OWN_CHAT_ONLY);
    const as = user;
    const idOf = async (host: string) => (await sessionIdIn(did, host)).replace(/^as_/, "h_");
    if (isCall(asked)) {
      const named = async (hosts: readonly { id: string }[]) => {
        for (const { id } of hosts) if ((await idOf(id)) === asked.on) return id;
        return undefined;
      };
      const host = (await named(knownHosts())) ?? (await named(await listHosts()));
      if (!host) return end(NO_HOST);
      await turn!.before;
      if (over) return;
      const done = await onHost(app, host, asked, stop.signal, async () => (await assistantRole.holds(did, true)) === true, turn!.went).catch((e: unknown) => (e instanceof CallError ? closed(e.code, e.message) : Promise.reject(e)));
      if ("closed" in done) return end(done);
      say({ done });
      return end();
    }
    const known = async (h: Host) => ({ id: await idOf(h.id), name: h.name, online: h.online, ...(h.agents && { agents: h.agents }), ...(h.resumes && { resumes: true as const }), ...(h.hidden && { hidden: h.hidden }) });
    if (asked.connect === undefined) {
      let last = "";
      const read = async () => {
        const hosts = await hostsFor(did, as);
        if ("closed" in hosts) return hosts.ended ? end(hosts) : undefined;
        const now = await Promise.all(hosts.map(known));
        if (last !== (last = JSON.stringify(now))) say({ hosts: now });
      };
      await read();
      if (!over) offs.push(onSessionsChanged(() => void read().catch(() => {})));
      return;
    }
    const hosts = await hostsFor(did, as);
    if ("closed" in hosts) return end(hosts);
    const ids = await Promise.all(hosts.map(known));
    const host = hosts[ids.findIndex((h) => h.id === asked.connect)];
    if (!host) return end(NO_HOST);
    if (!host.online) return end(closed("host-offline", `${host.name} is offline.`));
    if (host.old) return end(closed("needs-update", `${host.name} can't be read by a chat app yet. Update Alto's program on it.`, true));
    const client = typeof asked.client === "string" ? asked.client : "";
    const line = randomId(16);
    // The computer lets only a browser on its list read (harness-launcher). One that can't sign asks all the same: it hears why.
    const attach = await deviceKey().then((key) => sign(key, { aud: `https://alto-os.com/agentbase/hosts/${host.id}`, event: "session.read", to: { host: host.id, line }, data: { app: did, client } })).catch(() => undefined);
    if (over) return;
    const q = new URLSearchParams({ app: did, client, line, as });
    socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/api/cloud/agents/hosts/${encodeURIComponent(host.id)}/assistant?${q}`);
    socket.onopen = () => {
      if (attach) send(JSON.stringify({ attach }));
      say({ open: true });
    };
    socket.onmessage = (e: MessageEvent<string>) => say({ data: e.data });
    socket.onclose = ({ code }) => {
      // The role may have gone on another device: read again, which ends this page's other asks too, a start's sheet with them.
      if (code === LINE_CLOSED.ended) void loadRoles(true);
      end(closedBy(code, host.name));
    };
  };
  run().catch(() => end(NO_ANSWER));
  return { hear, end: () => end() };
}
