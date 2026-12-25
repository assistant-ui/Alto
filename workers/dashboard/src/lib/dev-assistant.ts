// The Developer page's assistant (pages/DevAsk.tsx has its conversation): a model that makes and changes dev apps with
// the agent tools (tools.ts), the ones an outside agent gets over WebMCP, and with its skills (dev-skills.ts), which
// it reads when their kind of work comes up.
//
// Its model calls go the way an app's do (capabilities/ai.ts serveAi, over a port of its own): the person is asked
// once whether it may use their AI, with a daily spend limit, and what it spends is metered against that limit.
import { askAgain, askToRaiseLimit, askToSetUpAi, grantsOf, requestPermission } from "./permissions";
import { serveAi } from "./capabilities/ai";
import { runningApps } from "./logs";
import { SKILLS } from "./dev-skills";
import { TOOL_DEFS } from "./tool-defs";
import { createTools } from "./tools";
import { runToolLoop, type LoopMessage, type LoopTool } from "../../../../packages/sdk/src/tool-loop.ts";

/** What the page hears as it answers. */
export interface AssistantEvents {
  /** A piece of the answer's text. */
  text: (delta: string) => void;
  /** A tool the model has started to call: what it calls it with is still being written, or about to run. */
  calling: (call: { id: string; name: string }) => void;
  /** A tool the model called, once it ran: what it gave back, or in `error` why it failed. */
  tool: (call: { name: string; input: Record<string, unknown>; output?: unknown; error?: string }) => void;
}

/** The most model calls one question gets: enough to write an app's files and read back what they log. */
const MAX_STEPS = 24;

/**
 * Who the assistant is where an app is named (the AI question, Settings' App permissions): its AI grant, limit and
 * spend are under this id. It is part of Alto, so its publisher is Alto's host, checked.
 */
const ID = "did:web:appos.assistant-ui.workers.dev:shell:developer";
export const DEV_ASSISTANT = { id: ID, bundleId: ID, verifiedId: ID, name: "Developer's assistant", key: "developer-assistant" };

/**
 * Why the assistant's AI is a no without a question to answer: the account holding its answer is out of reach
 * ("unreadable"), or the person answered Don't allow ("refused": kept, and Settings' App permissions turns it on).
 * Undefined: the question was closed, and may be asked again (askToAllowAi).
 */
export async function aiBlocked(): Promise<"unreadable" | "refused" | undefined> {
  const { ai } = await grantsOf(ID);
  return ai === "unread" ? "unreadable" : ai === "denied" ? "refused" : undefined;
}
/** Asks the person again whether the assistant may use AI, after they closed the question (the chat's Allow AI). */
export const askToAllowAi = () => askAgain(DEV_ASSISTANT, "ai");
/** The words for the account out of reach. */
export const ACCOUNT_UNREADABLE = "Can't reach your Alto account right now, so the assistant's AI permission can't be read. Try again in a moment.";

/** What it may do: everything about a dev app but putting it on the home screen, which stays the person's button. */
const TOOLS = ["list_apps", "create_dev_app", "write_file", "read_file", "list_files", "delete_file", "open_app", "get_app_logs"];

const SYSTEM = `You are the assistant on Alto's Developer page. You help the person make and change their dev apps with your tools: do the work, don't describe how.

A dev app is a folder of text files that runs in the browser with no build step: plain HTML, CSS and ES modules. /index.html at the root is its page, and /favicon.svg its icon. Files are text only, so draw pictures as SVG. Keep an app in its own files rather than loading scripts or styles from other sites. Saving a file reloads the app in the preview beside the code.

To make an app, call create_dev_app, then write_file each file whole, its icon first (the app-icon skill), styled as the base-design skill says: every app you make or restyle is in Base unless the person asks for another look. To change one, read_file what you will change, then write_file it whole. To change a dev app that isn't the one open, find it with list_apps and open_app it first, so the person sees it change. get_app_logs shows what the app logged since, errors included.

You have skills: how to do one kind of work well. Before doing work a skill covers, call skill with its name and do as it says. Read one once in a conversation. Your skills:
${SKILLS.map((s) => `- ${s.name}: ${s.description}`).join("\n")}

Answer in a few plain sentences without Markdown: what you made or changed, and what to try.`;

/** The assistant's own tool: what it is about to do, shown to the person as a list before it starts. */
const PLAN_TOOL: LoopTool = {
  name: "plan",
  description: "Shows the person the steps you are about to take, before you take them.",
  inputSchema: {
    type: "object",
    properties: { steps: { type: "array", items: { type: "string" }, description: "The steps in order, a short line each." } },
    required: ["steps"],
  },
  execute: async () => "Shown. Carry the steps out now, as far as your tools allow.",
};

/** The assistant's own tool: a skill's instructions, by name. */
const SKILL_TOOL: LoopTool = {
  name: "skill",
  description: "Reads one of your skills: the instructions for a kind of work. Call it before doing that work.",
  inputSchema: { type: "object", properties: { name: { type: "string", enum: SKILLS.map((s) => s.name) } }, required: ["name"] },
  execute: async (input: Record<string, unknown>) => {
    const skill = SKILLS.find((s) => s.name === input.name);
    if (!skill) throw new Error(`There is no skill named ${String(input.name)}. Your skills: ${SKILLS.map((s) => s.name).join(", ")}.`);
    return skill.body;
  },
};

/** One call of `model` over a port, as an app's: the options in, the stream's parts out. Stopped, it throws the signal's reason. */
async function* call(model: string, options: Record<string, unknown>, signal: AbortSignal): AsyncGenerator<Record<string, unknown>> {
  signal.throwIfAborted();
  const { port1, port2 } = new MessageChannel();
  type Message = { part?: Record<string, unknown>; done?: true; error?: { code: string; message: string } };
  const waiting: Message[] = [];
  let wake = () => {};
  const stop = serveAi(port1, ID, {
    allowed: () => requestPermission(DEV_ASSISTANT, "ai"),
    onNotConfigured: () => askToSetUpAi(DEV_ASSISTANT),
    onOverLimit: () => askToRaiseLimit(DEV_ASSISTANT),
  });
  port2.onmessage = (e) => {
    waiting.push(e.data as Message);
    wake();
  };
  const onAbort = () => wake();
  signal.addEventListener("abort", onAbort);
  port2.postMessage({ op: "stream", options, model });
  try {
    for (;;) {
      signal.throwIfAborted();
      const m = waiting.shift();
      if (!m) {
        await new Promise<void>((resolve) => (wake = resolve));
        continue;
      }
      if (m.error) throw Object.assign(new Error(m.error.message), { code: m.error.code });
      if (m.done) return;
      if (m.part) yield m.part;
    }
  } finally {
    signal.removeEventListener("abort", onAbort);
    stop();
    port2.close();
  }
}

/**
 * Answers the last of `messages` (this conversation so far, the question at its end; it gets each step). `open` is
 * the app on screen, so "this app" means it. A new app is opened as soon as it exists. `navigate` is for the thread on
 * screen: the caller ignores it for a thread left answering in the background.
 */
export async function askDevAssistant(
  messages: LoopMessage[],
  { open, navigate, signal, model, ...events }: { open?: { id: string; name: string }; navigate: (path: string) => void; signal: AbortSignal; model: string } & AssistantEvents,
): Promise<void> {
  const impls = createTools({ navigate, runningApps });
  const tools: LoopTool[] = TOOL_DEFS.filter((t) => TOOLS.includes(t.name)).map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
    execute: async (input: Record<string, unknown>) => {
      const out = await impls[t.name](input);
      if (t.name !== "create_dev_app") return out;
      navigate((out as { viewer: string }).viewer);
      // A new app has no icon yet: said where the model reads it next.
      return { ...(out as object), icon: "None yet. Write /favicon.svg as the app-icon skill says, unless the person gave an icon or asked for none." };
    },
  }));
  tools.push(SKILL_TOOL);
  tools.push(PLAN_TOOL);
  const system = { role: "system" as const, content: [SYSTEM, "Before work of more than a step or two, call plan with the steps, then carry them out.", open ? `The app open now is "${open.name}", id ${open.id}.` : "No app is open now."].join("\n\n") };
  messages.unshift(system);
  await runToolLoop({
    call: (options, signal) => call(model, options, signal),
    options: { maxOutputTokens: 16_000 },
    messages,
    tools,
    signal,
    maxSteps: MAX_STEPS,
    failed: (code, message) => Object.assign(new Error(message), { code }),
    tooMany: () => new Error("That took more steps than one question gets. Ask again to carry on."),
    onText: events.text,
    onPart: (p) => {
      if (p.type === "tool-input-start") events.calling({ id: p.id as string, name: p.toolName as string });
      else if (p.type === "tool-call") events.calling({ id: p.toolCallId as string, name: p.toolName as string });
    },
    onTool: ({ name, input, output, error }) => events.tool({ name, input: input as Record<string, unknown>, output, ...(error && { error }) }),
  });
}
