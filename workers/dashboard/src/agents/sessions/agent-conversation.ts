// The conversation of a session, for the file whose app started it (alto.agents.watchConversation and interrupt): read
// from the cloud's copy of the agent's log, and its turn stopped by a command this person's browser signs, as Chat does.
// agent-start.ts finds the session among those the file started. The cloud looks at the file, the person's access to it
// and the session again on every read, and before the command is signed (routes.ts /trace).
import type { AgentMessage } from "../../../../../packages/sdk/src/page/agents";
import { personIn, type AgentsWatch } from "./agent-start";
import type { Step } from "@assistant-ui/trajectory";
import { accountNow } from "../../account/session";
import { CloudError } from "../../platform/cloud/request";
import { grantsOf } from "../../runtime/permissions/permissions";
import { CallError, command } from "../assistant/host-calls";
import { listHosts, readTrace, SessionError } from "./session-client";
import { saidByPerson, watchTrace } from "./agent-trace";

/** The most conversations one frame watches at once. */
const WATCHES_MAX = 8;
/** What ends a watch: the file may not read it any more. Anything else (no connection, a cloud that doesn't answer) is tried again. */
const OVER = ["no-session", "forbidden", "no-trace", "signed-out", "other-user", "denied"];

/** What the person and the agent said, and the agent's tool calls: no reasoning, no system text, nothing else of the log. */
function messages(steps: readonly Step[]): AgentMessage[] {
  const text = (parts: Step["content"]) => (parts ?? []).flatMap((p) => ((!p.type || p.type === "text") && p.text ? [p.text] : [])).join("\n");
  return steps.flatMap((step): AgentMessage[] => {
    const { source, content, actions } = saidByPerson(step);
    if (source !== "user" && source !== "agent") return [];
    const words = text(content).trim();
    const tools = actions?.filter((a) => a.type === "tool").map((a) => ({
      name: a.name ?? "",
      ...(a.arguments && { arguments: a.arguments }),
      ...(a.output && { output: text(a.output) }),
      ...(a.errored && { failed: true as const }),
    }));
    return words || tools?.length ? [{ role: source === "user" ? "user" : "assistant", text: words, ...(tools?.length && { tools }) }] : [];
  });
}

/** One call from the page of `app` on file `lw`. `find`: the person, and the session it names, or why this file can't have it. */
export async function conversationCall({ app, lw, find }: { app: string; lw: string; find: () => Promise<{ user: string; id: string }> }, msg: Record<string, unknown>, frame: AgentsWatch): Promise<Record<string, unknown>> {
  /** Found by the watch's own read: what can't be read as it starts is tried again, as later. */
  let of: Awaited<ReturnType<typeof find>> | undefined;
  /** The log after `after`, when all of this still holds once it is here. */
  const read = async (after: number) => {
    const { user, id } = (of ??= await find());
    const page = await readTrace(id, after, { app, lw, as: user });
    const { agents } = await grantsOf(app);
    personIn(accountNow(), user);
    if (frame.signal.aborted || agents !== "granted") throw new CloudError("denied", "This app isn't allowed to use your agent sessions.");
    return page;
  };
  if (msg.op === "watch") {
    const { watch } = msg;
    const all = frame.conversations;
    if (typeof watch !== "string" || !watch || all.has(watch)) throw new CloudError("bad-request", "Use a new watch id.");
    if (all.size >= WATCHES_MAX) throw new CloudError("too-many", `A page watches ${WATCHES_MAX} conversations at most.`);
    const post = (data: object) => frame.post({ type: "alto:agent-conversation", watch, ...data });
    const off = watchTrace(
      read,
      (log, changed) => changed && post({ messages: messages(log?.fold.steps ?? []) }),
      (e) => {
        if (!(e instanceof SessionError || e instanceof CloudError) || !OVER.includes(e.code)) return;
        stop();
        post({ error: e.code, message: e.message });
      },
    );
    const stop = () => {
      off();
      all.delete(watch);
    };
    all.set(watch, stop);
    return {};
  }
  if (msg.op !== "interrupt") throw new CloudError("bad-request", "Unknown conversation operation.");
  try {
    const { id } = (of = await find());
    const host = (await listHosts()).find((h) => h.sessions.some((s) => s.id === id));
    if (!host) throw new CloudError("offline", "Alto can't find this session's host.");
    // No log is that long: only whether the file may read it.
    await command(host.id, { session: id, beforeSign: async () => void (await read(Number.MAX_SAFE_INTEGER)) }, { event: "interrupt" }, frame.signal);
    return {};
  } catch (e) {
    throw e instanceof CallError ? new CloudError(e.code, e.message) : e;
  }
}
