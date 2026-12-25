// The assistant: a model that makes and changes apps with the tools below. It asks the person's model through Alto
// (aiCall: Alto asks them once, and holds the key and the limit), and works on a draft through alto.drafts, which reaches
// only the drafts Chat made. All of it is what any app may do.
//
// Its skills (how an app looks, how its icon is drawn), its models and its ideas are still the shell's own chat's too, so
// both read them from there until that chat goes.
import { aiCall, alto, CloudError, type StreamPart } from "@alto-os/sdk";
import { NOT_RUN, runToolLoop, type LoopMessage, type LoopTool } from "../../../packages/sdk/src/tool-loop.ts";
import { SKILLS } from "../../../workers/dashboard/src/lib/dev-skills.ts";
import { MAX_KEPT, type Made, type Message, type Part } from "../backend/src/chat";

/** The most model calls one question gets: enough to write an app's files and read back what they log. */
const MAX_STEPS = 24;
/** How long a draft takes to start again after a write, before its logs say how that went. */
const STARTS_MS = 1500;

const SYSTEM = `You are Chat, the assistant in Alto. You help the person make and change apps with your tools: do the work, don't describe how. You can also just talk, when that is what they want.

This conversation is about one app at a time: a draft, which runs beside it. An app is a folder of text files that runs in the browser with no build step: plain HTML, CSS and ES modules. /index.html at the root is its page, and /favicon.svg its icon. Files are text only, so draw pictures as SVG. Keep an app in its own files rather than loading scripts or styles from other sites. Saving a file starts the draft again.

To make an app, call create_dev_app, then write_file each file whole, its icon first (the app-icon skill), styled as the base-design skill says: every app you make or restyle is in Base unless the person asks for another look. To change it, read_file what you will change, since the person may have changed it too, then write_file it whole. What you wrote earlier may be cut short here: read it again before you change it. get_app_logs shows what the app logged, errors included, while the person has it open.

A draft is on Home only once the person adds it: the menu over it has Add to Home. You can't do that for them, nor open or delete their apps.

You have skills: how to do one kind of work well. Before doing work a skill covers, call skill with its name and do as it says. Read one once for each question that needs it. Your skills:
${SKILLS.map((s) => `- ${s.name}: ${s.description}`).join("\n")}

Before work of more than a step or two, call plan with the steps, then carry them out.

Answer in a few plain sentences without Markdown: what you made or changed, and what to try.`;

/** What a new draft shows until its page is written. */
const START = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>New app</title><style>body{display:grid;place-items:center;height:100vh;margin:0;font:14px system-ui;opacity:.6}</style><p>Being made…</p>`;

const object = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: "object", properties, required, additionalProperties: false });
const PATH = { type: "string", description: 'File path inside the app, e.g. "/index.html" or "src/main.js".' };

/** The paths of files as a bundle has them, whichever way the model wrote one. */
const same = (a: string, b: string) => a.replace(/^\/+/, "") === b.replace(/^\/+/, "");

/** The draft the conversation is about, as the tools read and change it. */
export interface Work {
  made: Made | undefined;
  /** A draft was made: the conversation is about it now. */
  make(made: Made): void;
}

function toolsOf(work: Work): LoopTool[] {
  let written = 0;
  const draft = () => {
    if (!work.made) throw new Error("There is no app in this conversation yet. create_dev_app makes one.");
    return work.made.id;
  };
  /** A call on the draft: one that isn't in this browser says what that means here. */
  const on = async <T>(call: (id: string) => Promise<T>): Promise<T> => {
    try {
      return await call(draft());
    } catch (e) {
      if (!(e instanceof CloudError) || e.code !== "no-draft") throw e;
      throw new Error(`The draft "${work.made!.name}" isn't in this browser: it was deleted, or made in another one. Tell the person, and offer to make it again here.`);
    }
  };
  return [
    {
      name: "create_dev_app",
      description: "Makes a new app, a draft, and shows it. This conversation is about it from then on.",
      inputSchema: object({ name: { type: "string", description: "Display name." } }),
      execute: async ({ name }: { name: string }) => {
        const id = await alto.drafts.create(name, { "/index.html": START });
        work.make({ id, name });
        return { made: name, icon: "None yet. Write /favicon.svg as the app-icon skill says, unless the person gave an icon or asked for none." };
      },
    },
    {
      name: "write_file",
      description: "Creates or replaces a text file of the app, which starts again.",
      inputSchema: object({ path: PATH, content: { type: "string", description: "Full file text." } }),
      execute: async ({ path, content }: { path: string; content: string }) => {
        await on((id) => alto.drafts.write(id, { [path]: String(content ?? "") }));
        written = Date.now();
        return { ok: true, size: String(content ?? "").length };
      },
    },
    {
      name: "read_file",
      description: "Reads a text file of the app.",
      inputSchema: object({ path: PATH }),
      execute: async ({ path }: { path: string }) => {
        const file = Object.entries(await on((id) => alto.drafts.read(id))).find(([p]) => same(p, path));
        if (!file) throw new Error(`There is no file ${path}.`);
        return file[1];
      },
    },
    {
      name: "list_files",
      description: "Lists the app's files with their sizes.",
      inputSchema: object({}),
      execute: async () => Object.entries(await on((id) => alto.drafts.read(id))).map(([path, text]) => ({ path, size: text.length })),
    },
    {
      name: "delete_file",
      description: "Deletes a file of the app.",
      inputSchema: object({ path: PATH }),
      execute: async ({ path }: { path: string }) => (await on((id) => alto.drafts.write(id, { [path]: null })), { ok: true }),
    },
    {
      name: "get_app_logs",
      description: "Console output, uncaught errors and failed loads of the app, oldest first. `since`: the last seq you saw, for only what came after.",
      inputSchema: object({ since: { type: "number" } }, []),
      execute: async ({ since }: { since?: number }) => {
        await new Promise((r) => setTimeout(r, Math.max(0, written + STARTS_MS - Date.now())));
        try {
          return { logs: await on((id) => alto.drafts.logs(id, since)) };
        } catch (e) {
          if (e instanceof CloudError && e.code === "not-running") return { logs: [], hint: "The person doesn't have the app open in this window, so it isn't running." };
          throw e;
        }
      },
    },
    {
      name: "skill",
      description: "Reads one of your skills: the instructions for a kind of work. Call it before doing that work.",
      inputSchema: object({ name: { type: "string", enum: SKILLS.map((s) => s.name) } }),
      execute: ({ name }: { name: string }) => {
        const skill = SKILLS.find((s) => s.name === name);
        if (!skill) throw new Error(`There is no skill named ${String(name)}. Your skills: ${SKILLS.map((s) => s.name).join(", ")}.`);
        return skill.body;
      },
    },
    {
      name: "plan",
      description: "Shows the person the steps you are about to take, before you take them.",
      inputSchema: object({ steps: { type: "array", items: { type: "string" }, description: "The steps in order, a short line each." } }),
      execute: () => "Shown. Carry the steps out now, as far as your tools allow.",
    },
  ];
}

/** Text cut to what is kept of a step, saying so. */
export const cutTo = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}\n[cut here: ${text.length} characters in all]` : text);
export const cut = (text: string) => cutTo(text, MAX_KEPT);
/** Whether something of a step was cut. */
export const isCut = (v: unknown): boolean => (typeof v === "string" ? /\n\[cut here: \d+ characters in all\]$/.test(v) : !!v && typeof v === "object" && Object.values(v).some(isCut));
export const cutAll = (v: Record<string, unknown>) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? cut(x) : x]));

/** What came back from a step, as it is kept. */
export function cutOutput(output: unknown): unknown {
  const back = typeof output === "string" ? cut(output) : (output ?? null);
  const text = JSON.stringify(back);
  return text.length > 2 * MAX_KEPT ? cut(text) : back;
}

/** The most of pictures one question sends along: Alto takes 4 MB in all. */
const MAX_PICTURES = 2_500_000;

/** The conversation as the model reads it (the AI SDK's messages): a step with what came back after it. Only the newest pictures go. */
function toWire(messages: readonly Message[]): LoopMessage[] {
  const wire: LoopMessage[] = [];
  let room = MAX_PICTURES;
  const sent = new Set<object>();
  for (const f of messages.flatMap((m) => (m.from === "person" ? (m.files ?? []) : [])).reverse()) if (f.type === "image" && (room -= f.data.length) >= 0) sent.add(f);
  for (const m of messages) {
    if (m.from === "person") {
      const files = (m.files ?? []).map((f) => {
        if (f.type === "image" && !sent.has(f)) return { type: "text", text: `[A picture was here: ${f.name}. It is no longer sent along; ask for it again if you need it.]` };
        const picture = f.type === "image" ? /^data:([^;,]+);base64,(.*)$/s.exec(f.data) : null;
        return picture ? { type: "file", mediaType: picture[1], data: { type: "data", data: picture[2] } } : { type: "text", text: `<attachment name=${JSON.stringify(f.name)}>\n${f.data}\n</attachment>` };
      });
      const content = [...(m.text ? [{ type: "text", text: m.text }] : []), ...files];
      if (content.length) wire.push({ role: "user", content });
      continue;
    }
    let said: unknown[] = [];
    let results: unknown[] = [];
    const end = () => {
      if (said.length) wire.push({ role: "assistant", content: said });
      if (results.length) wire.push({ role: "tool", content: results });
      [said, results] = [[], []];
    };
    m.parts.forEach((p, i) => {
      if (p.type === "text") {
        if (results.length) end();
        if (p.text.trim()) said.push({ type: "text", text: p.text });
        return;
      }
      const call = { toolCallId: `${m.id}-${i}`, toolName: p.name };
      said.push({ type: "tool-call", ...call, input: p.input });
      const output = p.error !== undefined ? { type: "error-text", value: p.error } : p.output === undefined ? { type: "error-text", value: NOT_RUN } : typeof p.output === "string" ? { type: "text", value: p.output } : { type: "json", value: p.output };
      results.push({ type: "tool-result", ...call, output });
    });
    end();
  }
  return wire;
}

/** A stream's parts (not every browser iterates a ReadableStream). */
async function* parts(stream: ReadableStream<StreamPart>): AsyncGenerator<StreamPart> {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** What an answer is so far. `doing`: the tool being called now, whose input may still be on its way. `stepped`: a step just ended. */
export interface Progress {
  parts: Part[];
  doing?: string;
  model?: string;
  stepped?: true;
}

/** Answers the last of `messages`, telling how far it is; throws why it couldn't go on, or the signal's reason. */
export async function answer({ messages, model, work, front, signal, tell }: { messages: readonly Message[]; model: string; work: Work; /** What the person has in front, in Alto's words. */ front?: string; signal: AbortSignal; tell: (now: Progress) => void }): Promise<void> {
  const now: Part[] = [];
  let doing: string | undefined;
  let answered: string | undefined;
  const say = (stepped?: true) => tell({ parts: [...now], ...(doing && { doing }), ...(answered && { model: answered }), ...(stepped && { stepped }) });
  const about = work.made ? `The app this conversation is about is "${work.made.name}".` : "There is no app in this conversation yet.";
  await runToolLoop({
    call: (options, signal) => parts(aiCall(options, model, signal)),
    options: { maxOutputTokens: 16_000 },
    messages: [{ role: "system", content: [SYSTEM, about, front].filter(Boolean).join("\n\n") }, ...toWire(messages)],
    tools: toolsOf(work),
    signal,
    maxSteps: MAX_STEPS,
    failed: (code, message) => new CloudError(code, message),
    tooMany: () => new CloudError("too-many-steps", "That took more steps than one question gets. Ask again to carry on."),
    onText: (delta) => {
      doing = undefined;
      const last = now[now.length - 1];
      if (last?.type === "text") now[now.length - 1] = { type: "text", text: last.text + delta };
      else now.push({ type: "text", text: delta });
      say();
    },
    onPart: (p) => {
      if (p.type === "response-metadata" && typeof p.modelId === "string") answered = p.modelId;
      if (p.type === "tool-input-start" || p.type === "tool-call") {
        doing = String(p.toolName);
        say();
      }
    },
    onTool: ({ name, input, output, error }) => {
      doing = undefined;
      now.push({ type: "step", name, input: cutAll((input ?? {}) as Record<string, unknown>), ...(error !== undefined ? { error: cut(error) } : { output: cutOutput(output) }) });
      say(true);
    },
  });
}
