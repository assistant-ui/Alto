// What both ways of showing a run's output (output.tsx's log, trace.tsx's trace) draw a tool call with: its icon, a
// shell command laid out and in color, and a block of text as written.
import { cn } from "appos-ui";
import { highlightFence } from "appos-ui/highlight";
import { Bot, FilePenLine, FilePlus2, FileText, FolderSearch, Globe, ListChecks, Search, SquareTerminal, Wrench, type LucideIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { fold } from "cmdfold";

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
export const local = (path: string) => (path.startsWith("/work/") ? path.slice("/work/".length) : path);

/** A tool's icon, by its name. */
export const toolIcon = (name: string): LucideIcon => ICONS[name] ?? Wrench;

/** `code` in color as HTML, once appos-ui/highlight has it; undefined until then, or for a language it doesn't know. */
export function useHighlighted(code: string, language: string): string | undefined {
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

/** A shell command laid out one command per line (cmdfold) and in color, with the command as written a click away. */
export function Command({ command }: { command: string }) {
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

/** Text as written, in a block that scrolls past a few hundred pixels; red for what failed. */
export const Pre = ({ children, error }: { children: string; error?: boolean | undefined }) => (
  <pre className={cn("max-h-80 overflow-auto rounded-md bg-foreground/[0.04] px-2.5 py-2 font-mono text-caption leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]", error && "text-destructive")}>{children}</pre>
);
