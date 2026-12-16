// A run's output as a conversation: the agent's reply, drawn with assistant-ui. The log (store.ts's entries) becomes one
// assistant message: what the agent said is Markdown, each tool call is a card with its result folded inside, and the
// runner's notes before and after are the reply's header (the agent and model) and footer (turns and time).
import { AssistantRuntimeProvider, MessagePrimitive, ThreadPrimitive, useExternalStoreRuntime, type ThreadMessageLike, type ToolCallMessagePartProps } from "@assistant-ui/react";
import { MarkdownTextPrimitive, type SyntaxHighlighterProps } from "@assistant-ui/react-markdown";
import { cn } from "appos-ui";
import { highlightFence } from "appos-ui/highlight";
import { Image, Link } from "appos-ui/markdown";
import { Bot, ChevronRight, CircleCheck, CircleX, FilePenLine, FilePlus2, FileText, FolderSearch, Globe, ListChecks, LoaderCircle, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { fold } from "cmdfold";
import remarkGfm from "remark-gfm";
import type { Entry, Run } from "../backend/src/store";

type Part = Exclude<ThreadMessageLike["content"], string>[number];
type Call = { type: "tool-call"; toolCallId: string; toolName: string; argsText: string; args: { title?: string }; result?: string; isError?: boolean };

/** The log as the reply: its leading notes, its parts, and its trailing notes. */
function replyOf(log: Entry[]): { head: Entry[]; parts: Part[]; tail: Entry[] } {
  const first = log.findIndex((e) => e.kind !== "note");
  if (first < 0) return { head: log, parts: [], tail: [] };
  let last = log.length - 1;
  while (log[last]!.kind === "note") last--;
  const parts: Part[] = [];
  const calls = new Map<string, Call>();
  let previous: Call | undefined;
  for (const [i, e] of log.slice(first, last + 1).entries()) {
    if (e.kind === "text") parts.push({ type: "text", text: e.text });
    else if (e.kind === "note") parts.push({ type: "data-note", data: e.text });
    else if (e.kind === "result") {
      const call = e.call === undefined ? undefined : calls.get(e.call);
      if (call) Object.assign(call, { result: e.text, isError: e.error === true });
    } else if (e.text.startsWith("  ✗ ")) {
      // Before build 3 the runner kept only a failed result, as a tool entry after its call.
      if (previous) Object.assign(previous, { result: e.text.slice(4), isError: true });
    } else {
      const space = e.text.indexOf(" ");
      const call: Call = { type: "tool-call", toolCallId: e.call ?? `entry-${first + i}`, toolName: space < 0 ? e.text : e.text.slice(0, space), argsText: space < 0 ? "" : e.text.slice(space + 1), args: e.title ? { title: e.title } : {} };
      calls.set(call.toolCallId, call);
      previous = call;
      parts.push(call);
    }
  }
  return { head: log.slice(0, first), parts, tail: log.slice(last + 1) };
}

export function Output({ log, status }: { log: Entry[]; status: Run["status"] }) {
  const running = status === "running";
  const { head, parts, tail } = useMemo(() => replyOf(log), [log]);
  const messages = useMemo<ThreadMessageLike[]>(() => [{ id: "reply", role: "assistant", content: parts, status: running ? { type: "running" } : { type: "complete", reason: "stop" } }], [parts, running]);
  const runtime = useExternalStoreRuntime({ messages, convertMessage: (m: ThreadMessageLike) => m, isRunning: running, isDisabled: true, onNew: async () => {} });
  if (!log.length) return <p className="py-10 text-center text-muted-foreground">{running ? "The agent is starting." : status === "queued" ? "The run waits for a runner." : "No output."}</p>;
  return (
    <article aria-label="Output" className="flex max-w-3xl flex-col gap-4 py-5">
      <header className="flex items-center gap-2.5">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground/[0.06] text-muted-foreground">
          <Bot aria-hidden className="size-4" />
        </span>
        <span className="min-w-0 text-meta text-muted-foreground">{head.map((e) => e.text).join(" · ") || "The agent"}</span>
      </header>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Messages>
          {() => (
            <MessagePrimitive.Root className="flex flex-col gap-3 [&>[data-tool]+[data-tool]]:-mt-1.5">
              <MessagePrimitive.Parts components={{ Text: Markdown, tools: { Fallback: ToolCard }, data: { by_name: { note: Note } } }} />
            </MessagePrimitive.Root>
          )}
        </ThreadPrimitive.Messages>
      </AssistantRuntimeProvider>
      {(tail.length > 0 || running) && (
        <footer className="flex items-start gap-2 border-t pt-3 text-meta text-muted-foreground">
          {running ? (
            <LoaderCircle aria-hidden className="mt-0.5 size-3.5 shrink-0 animate-spin" />
          ) : status === "failed" ? (
            <CircleX aria-hidden className="mt-0.5 size-3.5 shrink-0 text-destructive" />
          ) : (
            <CircleCheck aria-hidden className="mt-0.5 size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
          )}
          <span className="flex min-w-0 flex-col gap-0.5 [overflow-wrap:anywhere] whitespace-pre-wrap">{running && !tail.length ? "Working…" : tail.map((e, i) => <span key={i}>{e.text}</span>)}</span>
        </footer>
      )}
    </article>
  );
}

// --- The parts.

/** `code` in color as HTML, once appos-ui/highlight has it; undefined until then, or for a language it doesn't know. */
function useHighlighted(code: string, language: string): string | undefined {
  const [html, setHtml] = useState<{ code: string; html?: string }>();
  useEffect(() => {
    let live = true;
    void highlightFence(code, language).then((h) => live && setHtml({ code, html: h }), () => {});
    return () => {
      live = false;
    };
  }, [code, language]);
  return html?.code === code ? html.html : undefined;
}

/** A fenced code block in color, when appos-ui/highlight knows its language. */
function Code({ components: { Pre, Code }, language, code }: SyntaxHighlighterProps) {
  const html = useHighlighted(code, language);
  return <Pre>{html === undefined ? <Code>{code}</Code> : <Code dangerouslySetInnerHTML={{ __html: html }} />}</Pre>;
}

/** What the agent said, as Markdown in appos-ui's document look (.prose). Raw HTML in it shows as text, remote images as links. */
const Markdown = () => <MarkdownTextPrimitive className="prose" smooth={false} remarkPlugins={[remarkGfm]} components={{ a: Link, img: Image, SyntaxHighlighter: Code }} />;

/** A note of the runner's in the middle of the output. */
const Note = ({ data }: { data: unknown }) => <p className="text-meta whitespace-pre-wrap text-muted-foreground [overflow-wrap:anywhere]">{String(data)}</p>;

const ICONS: Record<string, LucideIcon> = {
  Bash: SquareTerminal,
  Write: FilePlus2,
  Edit: FilePenLine,
  MultiEdit: FilePenLine,
  NotebookEdit: FilePenLine,
  Read: FileText,
  Glob: FolderSearch,
  Grep: Search,
  WebFetch: Globe,
  WebSearch: Globe,
  TodoWrite: ListChecks,
  Task: Bot,
  Agent: Bot,
};

/** The agent's repository is /work in its container: a path in it shows from there. */
const local = (arg: string) => (arg.startsWith("/work/") ? arg.slice("/work/".length) : arg);

/**
 * A tool call: its icon, its name and its own title when it gives one (with the main argument under it), else the main
 * argument; folded inside, the argument whole (a shell command laid out one command per line) and what the tool
 * answered.
 */
function ToolCard({ toolName, args, argsText, result, isError, status }: ToolCallMessagePartProps) {
  const [open, setOpen] = useState(false);
  const Icon = ICONS[toolName] ?? Wrench;
  const title = typeof args.title === "string" ? args.title : undefined;
  const arg = local(argsText);
  const line = arg.split("\n", 1)[0]!;
  const answer = typeof result === "string" ? result : undefined;
  const more = answer !== undefined || (!!arg && (!!title || line !== arg || line.length > 40));
  const running = status.type === "running";
  const head = (
    <>
      <Icon aria-hidden className={cn("mt-0.5 size-3.5 shrink-0", isError ? "text-destructive" : "text-muted-foreground")} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="shrink-0 font-medium">{toolName}</span>
          {title ? <span className="min-w-0 truncate">{title}</span> : <span className="min-w-0 truncate font-mono text-muted-foreground">{line}</span>}
        </span>
        {title && line && <span className="min-w-0 truncate font-mono text-caption text-muted-foreground">{line}</span>}
      </span>
      {running && <LoaderCircle aria-label="Running" className="mt-0.5 size-3.5 shrink-0 animate-spin text-muted-foreground" />}
      {isError && <span className="shrink-0 text-destructive">Failed</span>}
    </>
  );
  return (
    <div data-tool className="overflow-hidden rounded-lg border bg-foreground/[0.02] text-meta">
      {more ? (
        <button type="button" aria-expanded={open} className="flex w-full items-start gap-2 px-3 py-2 text-left outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05]" onClick={() => setOpen((o) => !o)}>
          {head}
          <ChevronRight aria-hidden className={cn("mt-0.5 size-3.5 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        </button>
      ) : (
        <div className="flex items-start gap-2 px-3 py-2">{head}</div>
      )}
      {open && (
        <div className="flex flex-col gap-2 border-t px-3 py-2.5">
          {arg && (toolName === "Bash" ? <Command command={arg} /> : <Pre>{arg}</Pre>)}
          {answer !== undefined ? <Pre error={isError}>{answer || "(no output)"}</Pre> : !running && <p className="text-muted-foreground">Its result wasn't kept.</p>}
        </div>
      )}
    </div>
  );
}

/** A shell command laid out one command per line (cmdfold) and in color, with the command as written a click away. */
function Command({ command }: { command: string }) {
  const [raw, setRaw] = useState(false);
  const shown = raw ? command : fold(command);
  const html = useHighlighted(shown, "bash");
  return (
    <div className="relative">
      <pre className={cn("max-h-96 overflow-auto rounded-md bg-foreground/[0.04] py-2 pr-16 pl-2.5 font-mono text-caption leading-relaxed", raw ? "whitespace-pre-wrap [overflow-wrap:anywhere]" : "whitespace-pre")}>
        {html === undefined ? <code>{shown}</code> : <code dangerouslySetInnerHTML={{ __html: html }} />}
      </pre>
      <button type="button" aria-pressed={raw} className="absolute top-1.5 right-1.5 rounded-control px-1.5 py-0.5 text-caption text-muted-foreground outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50" onClick={() => setRaw((r) => !r)}>
        {raw ? "Laid out" : "As written"}
      </button>
    </div>
  );
}

const Pre = ({ children, error }: { children: string; error?: boolean | undefined }) => (
  <pre className={cn("max-h-80 overflow-auto rounded-md bg-foreground/[0.04] px-2.5 py-2 font-mono text-caption leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", error && "text-destructive")}>{children}</pre>
);
