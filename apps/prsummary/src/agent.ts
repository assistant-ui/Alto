// pr-summary's agent (its src/agent.ts) on appos.LanguageModel: Claude with one bash tool over an in-memory filesystem
// holding the PR (just-bash, in the page), and write_summary, which runs pr-summary's page checks. The model is
// appOS's AI capability, so every call runs on the person's own Anthropic key under the app's daily spend limit, and
// the shell caches each turn's prompt.
import { LanguageModel, type LanguageModelTool } from "@assistant-ui/appos";
import type { Bash } from "just-bash";
import { checkSummary } from "../vendor/src/check";
import { BLOCKS_DOC } from "../vendor/src/docs";
import { SYSTEM_PROMPT } from "../vendor/src/prompt";

export const MODEL = "claude-opus-5-5";

const MAX_TOOL_OUTPUT = 30_000;
const MAX_STEPS = 40;
/** Times the model is asked again when it stops without a page. */
const NUDGES = 2;

function truncate(s: string): string {
  return s.length <= MAX_TOOL_OUTPUT ? s : `${s.slice(0, MAX_TOOL_OUTPUT)}\n… (${s.length - MAX_TOOL_OUTPUT} more bytes cut; narrow the command with head, sed -n or grep)`;
}

/** Runs the agent over files already laid out as /pr; answers the accepted page. */
export async function runAgent(
  files: Record<string, string>,
  task: string,
  { shell, log, signal }: { shell: Promise<typeof import("just-bash")>; log: (line: string) => void; signal: AbortSignal },
): Promise<string> {
  let bash: Bash | undefined;
  let done: string | undefined;
  let steps = 0;
  const tools: LanguageModelTool[] = [
    {
      name: "bash",
      description: "Run a bash command over the PR's files (/pr) and scratch space (/tmp). Common coreutils, grep, sed, awk, find, jq.",
      inputSchema: {
        type: "object",
        properties: { command: { type: "string" } },
        required: ["command"],
        additionalProperties: false,
      },
      execute: async ({ command }: { command: string }) => {
        const { Bash } = await shell;
        signal.throwIfAborted();
        bash ??= new Bash({ files: { ...files, "/docs/blocks.md": BLOCKS_DOC }, cwd: "/pr" });
        log(`$ ${command.split("\n")[0]!.slice(0, 120)}`);
        const r = await bash.exec(command, { signal });
        const out = [r.stdout, r.stderr && `stderr: ${r.stderr}`, r.exitCode ? `exit ${r.exitCode}` : ""].filter(Boolean).join("\n");
        return truncate(out || "(no output)");
      },
    },
    {
      name: "write_summary",
      description: "Submit the finished one-page summary as markdown. Call once, at the end. Returns an error to fix if a review block's JSON is invalid.",
      inputSchema: {
        type: "object",
        properties: { markdown: { type: "string", description: "The whole page." } },
        required: ["markdown"],
        additionalProperties: false,
      },
      execute: ({ markdown }: { markdown: string }) => {
        const md = markdown.trim();
        const problem = md ? checkSummary(md) : "markdown is empty.";
        if (problem) {
          log(`write_summary sent back: ${problem}`);
          throw new Error(problem);
        }
        done = md;
        return "Saved.";
      },
    },
  ];

  const session = await LanguageModel.create({
    model: MODEL,
    initialPrompts: [{ role: "system", content: SYSTEM_PROMPT }],
    // The 4,096 tokens a call writes unless it asks for more: a page is well under that.
    tools,
    signal,
  });
  try {
    for (let nudge = 0; nudge <= NUDGES && !done && steps < MAX_STEPS; nudge++) {
      const start = steps;
      let stopped = false;
      await session.prompt(nudge ? "Call write_summary with the page." : task, {
        signal,
        stopWhen: (step) => {
          steps = start + step.index + 1;
          return (stopped = done !== undefined || steps >= MAX_STEPS);
        },
      });
      // A prompt that ended on an answer without tools made one more model call than its tool steps.
      if (!stopped) steps++;
    }
  } finally {
    session.destroy();
  }
  if (!done) throw new Error(`No summary after ${steps} steps.`);
  return `${done}\n`;
}
