// The Agent run tab: where the example came from, as a chat. What the agent was asked (prompt.md) is the person's
// message; then the agent's run (trajectory.json, scripts/trajectory.ts) as its turns, headed once by the model
// and effort it ran at: what it said, and its tool calls (Calls), a click on one opening what came back in a popover.
// No timings per step; the run's totals close it. The run is a trajectory (@assistant-ui/trajectory's types; trajectory.ts names
// a call and adds up its cost); its first message is the prompt, so it shows once. Loaded on the first visit to the tab.
import type { Action, Step, TrajectoryDocument } from "@assistant-ui/trajectory";
import { BAKEOFF_NAMESPACE, type BakeoffCommand } from "@assistant-ui/trajectory/convert";
import {
  attachBefore,
  piecesOf,
  statementsOf,
  statementState,
  writtenText,
  type CommandPiece as HeredocPiece,
  type CommandStatement as Statement,
  type Role,
} from "@assistant-ui/trajectory/tree";
import { actionFailed, actionLabel, cwdOf, formatCostUsd, runTotals } from "./trajectory.ts";
import { getFiletypeFromFileName } from "@pierre/diffs";
import { File, MultiFileDiff } from "@pierre/diffs/react";
import * as Popover from "@radix-ui/react-popover";
import { fold } from "cmdfold";
import {
  createContext,
  Fragment,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { loadGrammars, THEMES } from "./code-theme.ts";
import { markdownHtml } from "./markdown.ts";

const Text = ({ text }: { text: string }) => <div className="doc" dangerouslySetInnerHTML={{ __html: markdownHtml(text) }} />;

const said = (step: Step) =>
  (step.content ?? [])
    .map((p) => (p.action_id === undefined && (p.type ?? "text") === "text" ? (p.text ?? "") : ""))
    .join("")
    .trim();

/** A part of the agent's turn: what it said, what it thought (a summary, when the trace keeps one), or its calls. */
type Part = { text: string } | { thought: string } | { calls: Action[] };

/** A turn: the person's message, or the agent's steps up to the next one, each its words and calls in order. */
type Turn = { who: "user"; text: string } | { who: "agent"; parts: Part[] };

/** Adds a call to the turn: to the block before it when that is calls of the same tool, with no words between. */
function addCall(turn: { parts: Part[] }, action: Action) {
  const last = turn.parts.at(-1);
  if (last && "calls" in last && last.calls[0].name === action.name) last.calls.push(action);
  else turn.parts.push({ calls: [action] });
}

function turnsOf(document: TrajectoryDocument | undefined, prompt: string | undefined): { turns: Turn[]; cwd?: string } {
  const turns: Turn[] = prompt === undefined ? [] : [{ who: "user", text: prompt.trim() }];
  const root = document?.trajectories.find((t) => t.trajectory.parent_trajectory_id === undefined);
  if (!root) return { turns };
  for (const step of root.steps) {
    if (step.source === "user") {
      const text = said(step);
      // The run's first message is the prompt shown above, though an agent may wrap it in its own (Antigravity's
      // <USER_REQUEST>, with the time and the model picked).
      if (text && !(turns.length === 1 && turns[0].who === "user" && text.includes(turns[0].text))) turns.push({ who: "user", text });
      continue;
    }
    if (step.source !== "agent") continue;
    let turn = turns.at(-1);
    if (turn?.who !== "agent") turns.push((turn = { who: "agent", parts: [] }));
    const actions = new Map((step.actions ?? []).map((a) => [a.action_id, a]));
    for (const part of step.content ?? []) {
      const action = part.action_id === undefined ? undefined : actions.get(part.action_id);
      if (action) {
        addCall(turn, action);
        actions.delete(action.action_id);
      } else if (part.action_id === undefined && (part.type ?? "text") === "text" && part.text?.trim()) turn.parts.push({ text: part.text });
      else if (part.type === "reasoning" && part.reasoning?.text?.trim()) turn.parts.push({ thought: part.reasoning.text.trim() });
    }
    for (const action of actions.values()) addCall(turn, action);
  }
  return { turns, cwd: cwdOf(root) };
}

/** A model's id as people say it ("claude-opus-5-5": "Opus 5.5", "gemini-4-neon": "Gemini 4 Neon"), else as it is. */
const modelName = (id: string) => {
  const cap = (w: string) => w[0].toUpperCase() + w.slice(1);
  const claude = /^claude-([a-z]+)-(\d+)(?:-(\d))?(?:-\d{8})?$/.exec(id);
  if (claude) return `${cap(claude[1])} ${claude[2]}${claude[3] ? `.${claude[3]}` : ""}`;
  if (/^gemini-[\w.-]+$/.test(id)) return id.split("-").map((w) => (/^\d/.test(w) ? w : cap(w))).join(" ");
  return id;
};

const EFFORTS: Record<string, string> = { low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max" };

/** The model the agent ran on, as people say it, and the effort when the trace records it. */
function modelOf(document: TrajectoryDocument): { claude: boolean; name: string; effort?: string } | undefined {
  const model = document.trajectories[0]?.trajectory.agent?.model;
  if (!model?.name) return undefined;
  const effort = model.reasoning_effort;
  return { claude: model.name.startsWith("claude-"), name: modelName(model.name), ...(effort && { effort: EFFORTS[effort] ?? effort }) };
}

const tokens = (n: number) => (n < 1000 ? `${n}` : n < 1e6 ? `${Math.round(n / 100) / 10}k` : `${Math.round(n / 1e5) / 10}M`);
const took = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
};

/** The whole run, once, at its end: "Worked for 18s · 7 steps · 140.5k in · 1.5k out · $0.16". */
function totalsLine(document: TrajectoryDocument): string | undefined {
  const t = runTotals(document);
  const line = [
    t.total_duration_ms !== undefined && `Worked for ${took(t.total_duration_ms)}`,
    t.total_steps !== undefined && `${t.total_steps} steps`,
    t.total_input_tokens !== undefined && `${tokens(t.total_input_tokens)} in`,
    t.total_output_tokens !== undefined && `${tokens(t.total_output_tokens)} out`,
    t.total_cost_usd !== undefined && formatCostUsd(t.total_cost_usd),
  ].filter(Boolean);
  return line.length ? line.join(" · ") : undefined;
}

const outputOf = (action: Action) =>
  (action.output ?? [])
    .map((p) => p.text ?? (p.data ? JSON.stringify(p.data, null, 2) : ""))
    .join("\n")
    .trim();

/** Diffs' viewer on the page's own background, so a command reads as part of the conversation, not a box. */
const CLEAR = ":host { --diffs-light-bg: transparent; --diffs-dark-bg: transparent; }";
/**
 * A piece moved right by whole columns, in the code's own columns: a heredoc's body a
 * step (2) in from the line that opens it, its closing word under that line. Indent guides are drawn over the
 * whole command (useGuides).
 */
const shifted = (p: Piece) => {
  const ch = p.body ? 2 : p.shift;
  return ch ? `[data-line] { margin-inline-start: ${ch}ch; }` : "";
};

/**
 * A command's lines with no padding above or before them, so its first line sits beside its icon and its text starts
 * where the agent's words do, and no scroll bar: Diffs scrolls its code sideways (overflow-x: scroll), and where
 * scroll bars take room (Safari, scroll bars shown) that adds a track under every piece. Its lines wrap, so nothing
 * needs it.
 */
const COMMAND = `${CLEAR} pre, code { margin-block: 0; padding-block: 0; } [data-line] { padding-inline-start: 0; hyphens: none !important; word-break: normal !important; overflow-wrap: anywhere !important; } code { overflow-x: hidden; scrollbar-width: none; }`;

/** How a call ended: failed (an error result), done (a result came back), or unknown (none in the trace). */
const stateOf = (action: Action) => (actionFailed(action) ? "failed" : action.output || action.end_time ? "done" : "unknown");

/**
 * What came back from a call, in a popover: Radix's (what shadcn's Popover wraps), drawn with the gallery's own CSS.
 * It opens under what was clicked (above it when there's no room below), within the transcript's scroller, its height
 * at most half the viewport's and scrolling inside, with an arrow at what it points to. Radix moves focus into it and
 * closes it on Esc or a click outside; focus goes back to the call. Nothing behind it dims.
 */
function Response({ action, command, pipedTo, cwd, onClose }: { action: Action; command?: BakeoffCommand; pipedTo?: string; cwd?: string; onClose?: () => void }) {
  const output = [outputOf(action), action.error?.message].filter(Boolean).join("\n");
  return (
    <Popover.Portal>
      <Popover.Content
        className="response-popover"
        aria-label={`Response: ${command ? command.text.split("\n", 1)[0] : callTitle(action, cwd)}`}
        side="bottom"
        align="start"
        sideOffset={6}
        collisionPadding={8}
        collisionBoundary={typeof document === "undefined" ? undefined : document.querySelector(".transcript-scroll")}
        // Focus goes to its scrolling body, so arrow keys and Page Up/Down scroll it.
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLElement).querySelector<HTMLElement>(".response-scroll")?.focus();
        }}
        onCloseAutoFocus={(e) => {
          if (!onClose) return;
          e.preventDefault();
          onClose();
        }}
      >
        <div className="response-scroll" tabIndex={-1}>
          {command ? <CommandResponse command={command} pipedTo={pipedTo} /> : <pre className="response-body">{output || "No output."}</pre>}
        </div>
        <Popover.Arrow className="response-arrow" width={12} height={6} />
      </Popover.Content>
    </Popover.Portal>
  );
}

/** A call's label, as a screen reader names its button. */
const callTitle = (action: Action, cwd?: string) => {
  const { description, subject } = actionLabel(action, cwd);
  return description ?? subject?.split("\n", 1)[0] ?? action.name ?? "Tool call";
};

/** How to link a file of the run to the example's Code tab, when the example has it (app.tsx). */
const FileLinks = createContext<((path: string) => string | undefined) | undefined>(undefined);

/** A file a command wrote to: a link to it in the Code tab when the example has it. */
function FileName({ path }: { path: string }) {
  const href = useContext(FileLinks)?.(path);
  return href ? <a href={href}>{path}</a> : <span>{path}</span>;
}

/** Bytes as people read them: "5 bytes", "1.2 KB", "3.4 MB". */
const sizeOf = (n: number) => (n === 1 ? "1 byte" : n < 1024 ? `${n} bytes` : n < 1024 * 1024 ? `${Math.round(n / 102.4) / 10} KB` : `${Math.round(n / (1024 * 102.4)) / 10} MB`);

/**
 * One recorded command, as a terminal shows it: a prompt and the command as typed (cmdfold's lines, highlighted), then
 * what it printed, stdout and then stderr (muted red), where else it wrote (a line a file it redirected to, linked to
 * the Code tab when the example has the file), what it sent to /dev/null (under a "discarded" divider, stdout muted),
 * and its exit status when it isn't 0, in red.
 */
function CommandResponse({ command: c, pipedTo }: { command: BakeoffCommand; pipedTo?: string }) {
  const cut = c.truncated ? "\n…" : "";
  const shown = (text?: string) => (text ? `${text.replace(/\n$/, "")}${cut}` : undefined);
  const split = c.stdout !== undefined || c.stderr !== undefined;
  const out = shown(split ? c.stdout : c.output);
  const err = split ? shown(c.stderr) : undefined;
  // What it sent to /dev/null, which Bakeoff kept: under a quiet divider.
  const gone = !!(c.discarded?.stdout || c.discarded?.stderr || c.discarded?.truncated);
  return (
    <div className="response-body terminal">
      <div className="terminal-input">
        <span className="terminal-prompt" aria-hidden="true">
          $
        </span>
        <File
          file={{ name: "command.sh", contents: fold(c.text.replace(/\n$/, "")).text, lang: "bash" }}
          options={{ theme: THEMES, disableFileHeader: true, disableLineNumbers: true, overflow: "wrap", unsafeCSS: COMMAND }}
        />
      </div>
      {out !== undefined && <pre className="terminal-out">{out}</pre>}
      {err !== undefined && <pre className="terminal-err">{err}</pre>}
      {c.redirects?.map((r, i) => (
        <p key={i} className="terminal-none">
          {r.fd === "stderr" ? "Sent stderr" : r.mode === "append" ? "Appended" : "Wrote"}
          {r.fd === "stdout" && r.bytes !== undefined && ` ${sizeOf(r.bytes)}`} to <FileName path={r.path} />
          {r.fd === "stderr" && !!r.bytes && ` (${sizeOf(r.bytes)})`}
        </p>
      ))}
      {out === undefined && err === undefined && !gone && !c.redirects?.length && (
        <p className="terminal-none">{pipedTo ? <>Piped to <code>{pipedTo}</code></> : c.truncated ? "Its output wasn't kept." : "No output"}</p>
      )}
      {gone && (
        <div className="terminal-discarded">
          <p className="terminal-divider">discarded</p>
          {c.discarded?.stdout && <pre className="terminal-muted">{`${c.discarded.stdout.replace(/\n$/, "")}${c.discarded.truncated ? "\n…" : ""}`}</pre>}
          {c.discarded?.stderr && <pre className="terminal-err">{`${c.discarded.stderr.replace(/\n$/, "")}${c.discarded.truncated ? "\n…" : ""}`}</pre>}
          {!c.discarded?.stdout && !c.discarded?.stderr && <p className="terminal-none">discarded output wasn't text</p>}
        </div>
      )}
      {!!c.exit_code && <span className="exit-pill">{`exit ${c.exit_code}`}</span>}
    </div>
  );
}

/**
 * A run of calls to one tool with no words between them. Shell commands are lines of their own, each after a terminal icon that
 * says how it ended (green done, red failed, grey unknown), laid out by cmdfold (which breaks lines only where the
 * shell allows them, its continuation lines indented under the icon) and highlighted as the Code tab highlights, a
 * heredoc's body in the language of the file it writes (pieces). When Bakeoff recorded the call's commands, each
 * command is a statement of its own (statementsOf): one that failed has a faint red background, one that didn't run
 * is faded and struck through, a hover marks one, and a click opens its own output and exit status. Any
 * other tool's calls are a block, each call's input as JSON. A click on a call opens what came back.
 */
function Calls({ calls, cwd }: { calls: Action[]; cwd?: string }) {
  if (calls.every((a) => a.canonical?.shell_command)) {
    return (
      <div className="shell">
        {calls.map((action) => (
          <Command key={action.action_id} action={action} cwd={cwd} />
        ))}
      </div>
    );
  }
  return (
    <Block icon={calls.every(touchesFile) ? <FileIcon /> : <ToolIcon />}>
      <div className="call" data-failed={calls.some(actionFailed) || undefined}>
        <div className="call-head">
          <span className="call-name">{calls[0].name ?? "Tool"}</span>
        </div>
        {calls.map((action) => (
          <Call key={action.action_id} action={action} cwd={cwd} />
        ))}
      </div>
    </Block>
  );
}

/**
 * A piece of a command (@assistant-ui/trajectory/tree's piecesOf), named for Diffs: bash, or a heredoc's body named for the file it writes
 * (`cat > vite.config.ts <<'EOF'`), so Diffs picks its language from the name as the Code tab's does, else plain text.
 */
type Piece = HeredocPiece & { name: string; lang?: "bash" | "text" };

const named = (parts: HeredocPiece[]): Piece[] =>
  parts.map((p) => ({
    ...p,
    ...(!p.body ? { name: "command.sh", lang: "bash" as const } : p.target ? { name: p.target.split("/").pop()! } : { name: "heredoc.txt", lang: "text" as const }),
  }));

/** A folded command as pieces to highlight, on one grid of whole columns (@assistant-ui/trajectory/tree's piecesOf). */
const pieces = (command: string): Piece[] => named(piecesOf(command));

/** One row of the agent's turn: an icon in the gutter, centered on the block's first line, and the block beside it. */
function Block({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <div className="block">
      <span className="block-icon">{icon}</span>
      <div className="block-body">{children}</div>
    </div>
  );
}

/** Lucide's icons (ISC), inline: what each block of the agent's turn is. */
const Icon = ({ children }: { children: ReactNode }) => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const MessageIcon = () => (
  <Icon>
    <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
  </Icon>
);
/** Lucide's "brain" (ISC), before what the agent thought. */
const ThoughtIcon = () => (
  <Icon>
    <path d="M12 5a3 3 0 1 0-5.997.125 4 4 0 0 0-2.526 5.77 4 4 0 0 0 .556 6.588A4 4 0 1 0 12 18Z" />
    <path d="M12 5a3 3 0 1 1 5.997.125 4 4 0 0 1 2.526 5.77 4 4 0 0 1-.556 6.588A4 4 0 1 1 12 18Z" />
    <path d="M15 13a4.5 4.5 0 0 1-3-4 4.5 4.5 0 0 1-3 4" />
  </Icon>
);

/**
 * A summary of the agent's thinking, faint: its first two lines, the rest on a click. Only a summary the two lines cut
 * short is a button (what overflows them, measured again when the column's width changes); one that fits is text.
 */
function Thought({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [cut, setCut] = useState(false);
  const el = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = el.current;
    if (!node || open) return;
    const measure = () => setCut(node.scrollHeight > node.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open, text]);
  const expandable = cut || open;
  const toggle = () => setOpen(!open);
  return (
    <div
      ref={el}
      className="thought"
      data-open={open || undefined}
      data-expandable={expandable || undefined}
      {...(expandable && {
        role: "button",
        tabIndex: 0,
        "aria-expanded": open,
        onClick: toggle,
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            toggle();
          }
        },
      })}
    >
      {text}
    </div>
  );
}

/** Claude's mark (assistant-ui's docs, components/icons/claude.tsx), in its own color. */
const ClaudeMark = () => (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="#D97757" aria-hidden="true">
    <path d="m4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z" />
  </svg>
);

const CheckIcon = () => (
  <Icon>
    <path d="M20 6 9 17l-5-5" />
  </Icon>
);
const CrossIcon = () => (
  <Icon>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Icon>
);
const FileIcon = () => (
  <Icon>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
  </Icon>
);
const ToolIcon = () => (
  <Icon>
    <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
  </Icon>
);

/** A call that reads or writes a file: its canonical form says so, or its tool's name does (read_file, Edit, Write). */
const touchesFile = (a: Action) =>
  !!(a.canonical?.file_read || a.canonical?.file_write || a.canonical?.file_delete) || /file|^(read|write|edit|multiedit)$/i.test(a.name ?? "");

/** Lucide's "terminal" (ISC), the >_ before a shell command, colored by how the call ended (styles.css). */
const TerminalIcon = () => (
  <Icon>
    <polyline points="4 17 10 11 4 5" />
    <line x1="12" x2="20" y1="19" y2="19" />
  </Icon>
);

interface Guide {
  left: number;
  top: number;
  height: number;
  diff?: "add" | "del";
}

/**
 * A command's indent guides, as an editor draws them (VS Code's): at each indent column (every 2), a line from the
 * first to the last of a run of lines nested deeper than that column, blank lines inside it included, line box to
 * line box, flush with the diff and statement highlights. The command's lines are on one grid: a piece's lines start at its column (`data-base`: a heredoc's body
 * 2 in from the line that opens it), plus their own indentation. Measured from the drawn lines, again when they
 * change or wrap differently.
 */
function useGuides(ref: RefObject<HTMLSpanElement | null>, parts: Piece[]): Guide[] {
  const [guides, setGuides] = useState<Guide[]>([]);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const measure = (): boolean => {
      const origin = box.getBoundingClientRect();
      const lines: { indent?: number; top: number; bottom: number; diff?: "add" | "del"; diffCol?: number }[] = [];
      let col0: number | undefined;
      let ch = 0;
      for (const piece of box.querySelectorAll<HTMLElement>(".shell-piece")) {
        const root = piece.querySelector("diffs-container")?.shadowRoot;
        // Not drawn yet: the observers below measure again once it is.
        if (!root?.querySelector("[data-line]")) return false;
        const base = Number(piece.dataset.base ?? 0);
        const isDiff = piece.dataset.diff !== undefined;
        for (const line of root.querySelectorAll<HTMLElement>("[data-line]")) {
          const r = line.getBoundingClientRect();
          const text = line.textContent ?? "";
          if (col0 === undefined) {
            const style = getComputedStyle(line);
            ch = parseFloat(style.fontSize) * 0.6;
            const probe = document.createElement("canvas").getContext("2d");
            if (probe) {
              probe.font = `${style.fontSize} ${style.fontFamily}`;
              ch = probe.measureText("0").width;
            }
            // Where the line's text starts: its padding less its (hanging) text indent (hang).
            col0 = r.left + parseFloat(style.paddingInlineStart) + parseFloat(style.textIndent) - origin.left - base * ch;
          }
          const blank = text.trim() === "";
          const lineType = isDiff ? line.getAttribute("data-line-type") : null;
          const diff: "add" | "del" | undefined =
            lineType === "change-addition" ? "add" : lineType === "change-deletion" ? "del" : undefined;
          // Diff lines carry their add/del marker on the heredoc's outer guide column (`base - 2`), even when blank.
          const diffCol = isDiff && base >= 2 ? base - 2 : undefined;
          lines.push({
            ...((!blank || isDiff) && { indent: base + (blank ? 0 : /^ */.exec(text)![0].length) }),
            top: r.top - origin.top,
            bottom: r.bottom - origin.top,
            ...(diff && { diff }),
            ...(diffCol !== undefined && { diffCol }),
          });
        }
      }
      if (col0 === undefined) return false;
      const out: Guide[] = [];
      const deepest = Math.max(0, ...lines.map((l) => l.indent ?? 0));
      for (let col = 0; col < deepest; col += 2) {
        let start = -1;
        let end = -1;
        const flush = () => {
          if (start < 0) return;
          // Split the guide along a diff's outer column by add/del/context so the 1px line itself turns green/red.
          let segStart = start;
          const segDiff = (i: number) => (lines[i]!.diffCol === col ? lines[i]!.diff : undefined);
          for (let i = start; i <= end; i++) {
            const cur = segDiff(i);
            const next = i < end ? segDiff(i + 1) : Symbol();
            if (cur !== next) {
              const top = lines[segStart]!.top;
              const bottom = lines[i]!.bottom;
              if (bottom > top) out.push({ left: col0! + col * ch, top, height: bottom - top, ...(cur && { diff: cur }) });
              segStart = i + 1;
            }
          }
          start = end = -1;
        };
        lines.forEach((l, i) => {
          if (l.indent === undefined) return; // a blank line belongs to the run around it
          if (l.indent > col) {
            // A run starts at the line under its parent, the last line at this column or less.
            if (start < 0) start = i;
            end = i;
          } else {
            flush();
          }
        });
        flush();
      }
      setGuides((before) => (JSON.stringify(before) === JSON.stringify(out) ? before : out));
      return true;
    };
    // Diffs draws each piece in a shadow root of its own, after this mounts: measure once they are all drawn, then
    // whenever one redraws or the box changes width (lines wrap differently).
    const resize = new ResizeObserver(() => void measure());
    const mutations = new MutationObserver(() => void measure());
    const watched = new Set<Element>();
    // Each piece's shadow root is there once its element upgrades; watch each as it comes, then measure on what
    // Diffs draws in it and on the box's size, never on a timer.
    const watch = () => {
      let all = true;
      for (const host of box.querySelectorAll("diffs-container")) {
        if (watched.has(host)) continue;
        if (!host.shadowRoot) {
          all = false;
          continue;
        }
        mutations.observe(host.shadowRoot, { childList: true, subtree: true });
        watched.add(host);
      }
      return all;
    };
    resize.observe(box);
    let frame = 0;
    const upgrade = () => {
      if (!watch()) frame = requestAnimationFrame(upgrade);
      measure();
    };
    upgrade();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [ref, parts.length]);
  return guides;
}

/** A statement's boxes, in the command's box: one a line it takes, from its first character to its last. */
type Boxes = { left: number; top: number; width: number; height: number }[];

/**
 * Each statement's boxes, measured from the drawn text (Diffs draws each piece in a shadow root of its own): again
 * when a piece redraws or the command's width changes, as useGuides measures.
 */
function useStatementBoxes(ref: RefObject<HTMLSpanElement | null>, parts: Piece[], statements: Statement[] | undefined): Boxes[] {
  const [boxes, setBoxes] = useState<Boxes[]>([]);
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box || !statements?.length) return;
    const lineOf = (g: number) => {
      const i = parts.findIndex((p) => g >= p.from && g < p.from + p.text.split("\n").length);
      const root = box.querySelectorAll(".shell-piece")[i]?.querySelector("diffs-container")?.shadowRoot;
      return root?.querySelector<HTMLElement>(`[data-line="${g - parts[i]!.from + 1}"]`) ?? undefined;
    };
    /** The text node and offset at column `col` of a drawn line. */
    const at = (line: HTMLElement, col: number): [Node, number] => {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let last: Node = line;
      let left = col;
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? "";
        // Columns count the text's own characters, not the wrap hints (breakHints).
        for (let i = 0; i < text.length; i++) {
          if (text[i] === "\u200B" || text[i] === "\u2060") continue;
          if (left === 0) return [node, i];
          left--;
        }
        last = node;
      }
      return [last, last.textContent?.length ?? 0];
    };
    const measure = () => {
      const origin = box.getBoundingClientRect();
      const out: Boxes[] = [];
      for (const s of statements) {
        const rects: Boxes = [];
        for (let g = s.line; g <= s.endLine; g++) {
          const pieceIdx = parts.findIndex((p) => g >= p.from && g < p.from + p.text.split("\n").length);
          const piece = parts[pieceIdx];
          if (piece?.body) {
            const el = box.querySelectorAll<HTMLElement>(".shell-piece")[pieceIdx];
            if (!el) return;
            const r = el.getBoundingClientRect();
            if (r.width && r.height) rects.push({ left: r.left - origin.left - 2, top: r.top - origin.top, width: r.width + 4, height: r.height });
            g = piece.from + piece.text.split("\n").length - 1;
            continue;
          }
          const line = lineOf(g);
          if (!line) return;
          const text = plain(line.textContent ?? "");
          const from = g === s.line ? s.start : text.length - text.trimStart().length;
          const to = g === s.endLine ? Math.min(s.end, text.length) : text.length;
          if (to <= from) continue;
          const range = document.createRange();
          range.setStart(...at(line, from));
          range.setEnd(...at(line, to));
          // One box a row the text takes (a long line wraps): its fragments' union.
          const rows = new Map<number, DOMRect[]>();
          for (const r of range.getClientRects()) if (r.width) (rows.get(Math.round(r.top)) ?? rows.set(Math.round(r.top), []).get(Math.round(r.top))!).push(r);
          for (const row of rows.values()) {
            const left = Math.min(...row.map((r) => r.left));
            const right = Math.max(...row.map((r) => r.right));
            const top = Math.min(...row.map((r) => r.top));
            const bottom = Math.max(...row.map((r) => r.bottom));
            rects.push({ left: left - origin.left - 2, top: top - origin.top, width: right - left + 4, height: bottom - top });
          }
        }
        out.push(rects);
      }
      setBoxes((before) => (JSON.stringify(before) === JSON.stringify(out) ? before : out));
    };
    const resize = new ResizeObserver(measure);
    const mutations = new MutationObserver(measure);
    const watched = new Set<Element>();
    let frame = 0;
    const watch = () => {
      let all = true;
      for (const host of box.querySelectorAll("diffs-container")) {
        if (watched.has(host)) continue;
        if (!host.shadowRoot) {
          all = false;
          continue;
        }
        mutations.observe(host.shadowRoot, { childList: true, subtree: true });
        watched.add(host);
      }
      if (!all) frame = requestAnimationFrame(watch);
      measure();
    };
    resize.observe(box);
    watch();
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutations.disconnect();
    };
  }, [ref, parts, statements]);
  return boxes;
}

const SKIPPED = "Didn't run: an earlier command failed";

function Command({ action, cwd }: { action: Action; cwd?: string }) {
  const state = stateOf(action);
  const command = action.canonical!.shell_command!.command;
  const recorded = (action.extensions?.[BAKEOFF_NAMESPACE] as { commands?: BakeoffCommand[] } | undefined)?.commands;
  const { parts, statements, rowRole } = useMemo(() => {
    const folded = fold(command).text;
    const lines = folded.split("\n");
    const rawParts = piecesOf(folded);
    const statements = recorded && statementsOf(lines, rawParts, recorded);
    const parts = named(attachBefore(rawParts, statements));
    // No record of what ran: the statements as the command reads.
    const roles: Role[] = (statements?.length ? statements : statementsOf(lines, rawParts, [])).map((s) => s.role);
    const rowRole: Role = roles.includes("edit") ? "edit" : roles.length > 0 && roles.every((r) => r === "read") ? "read" : "neutral";
    return { parts, statements, rowRole };
  }, [command, recorded]);
  const box = useRef<HTMLSpanElement>(null);
  const guides = useGuides(box, parts);
  const boxes = useStatementBoxes(box, parts, statements);
  const [hover, setHover] = useState<number>();
  const [markHover, setMarkHover] = useState(false);
  /** The statement under the pointer. */
  const under = (e: MouseEvent) => {
    const origin = box.current?.getBoundingClientRect();
    if (!origin) return undefined;
    const x = e.clientX - origin.left;
    const y = e.clientY - origin.top;
    const i = boxes.findIndex((rects) => rects.some((r) => x >= r.left && x <= r.left + r.width && y >= r.top && y <= r.top + r.height));
    return i < 0 ? undefined : i;
  };
  // What's open: the statement a click picked (one that ran), or the whole call (-1: without Bakeoff's record, or from
  // the keyboard). A click on what's open closes it.
  const [opened, setOpened] = useState<number>();
  const row = useRef<HTMLButtonElement>(null);
  const toggle = (e: MouseEvent<HTMLButtonElement>) => {
    const i = !statements || e.detail === 0 ? -1 : (under(e) ?? -2);
    if (i === -2 || (i >= 0 && statements![i]!.ran === "skipped")) return setOpened(undefined);
    setOpened(opened === i ? undefined : i);
  };
  // Where it points: the open statement's first box, or the row. Its context element is the row, so the popover
  // follows it as the transcript scrolls (floating-ui watches the row's scrolling ancestors).
  const anchor = useMemo(
    () => ({
      current: {
        get contextElement() {
          return row.current ?? undefined;
        },
        getBoundingClientRect: () => {
          const r = row.current?.getBoundingClientRect() ?? new DOMRect();
          const origin = box.current?.getBoundingClientRect();
          const first = opened !== undefined && opened >= 0 ? boxes[opened]?.[0] : undefined;
          return origin && first ? new DOMRect(origin.left + first.left, origin.top + first.top, first.width, first.height) : r;
        },
      },
    }),
    [opened, boxes],
  );
  const pickedStmt = opened !== undefined && opened >= 0 ? statements?.[opened] : undefined;
  const picked = pickedStmt?.ran;
  const hovered = hover === undefined ? undefined : statements?.[hover];
  return (
    <Popover.Root open={opened !== undefined} onOpenChange={(open) => !open && setOpened(undefined)}>
      <Popover.Anchor virtualRef={anchor} />
      <button
        ref={row}
        type="button"
        className="shell-row"
        data-statements={statements ? "" : undefined}
        data-role={rowRole}
        data-state={state}
        aria-haspopup="dialog"
        aria-expanded={opened !== undefined}
        aria-label={`${callTitle(action, cwd)}: show the response`}
        title={hovered?.ran === "skipped" ? SKIPPED : hovered?.ran.exit_code === undefined && hovered ? "Exit status not recorded" : undefined}
        // The row is outside the popover, so Radix would close it on this press: the click decides instead.
        onPointerDown={(e) => opened !== undefined && e.stopPropagation()}
        onClick={toggle}
        onMouseMove={(e) => statements && setHover(under(e))}
        onMouseLeave={() => {
          setHover(undefined);
          setMarkHover(false);
        }}
      >
        <span
          className="shell-mark"
          data-state={state}
          title={state === "failed" ? "Failed" : state === "done" ? "Done" : undefined}
          onMouseEnter={() => setMarkHover(true)}
          onMouseLeave={() => setMarkHover(false)}
        >
          <TerminalIcon />
        </span>
        <span
          className="shell-command"
          ref={box}
          data-hover={hover !== undefined || undefined}
          style={(markHover ? { "--st-all": 1 } : hover !== undefined ? { [`--st-${hover}`]: 1 } : undefined) as CSSProperties | undefined}
        >
          {boxes.map((rects, i) => {
            const stmt = statements![i]!;
            return rects.map((r, j) => (
              <span
                key={`${i}-${j}`}
                className="statement"
                data-state={statementState(stmt)}
                data-role={stmt.role}
                data-first={j === 0 || undefined}
                data-hover={markHover || hover === i || undefined}
                style={r}
                aria-hidden="true"
              />
            ));
          })}
          {parts.map((p, i) => (
            <CommandPiece key={i} piece={p} marks={statements && marksOf(p, statements)} />
          ))}
          {guides.map((g, i) => (
            <span key={i} className="indent-guide" data-diff={g.diff} style={{ left: g.left, top: g.top, height: g.height }} aria-hidden="true" />
          ))}
        </span>
      </button>
      {opened !== undefined && (
        <Response
          action={action}
          cwd={cwd}
          command={picked && picked !== "skipped" ? picked : undefined}
          pipedTo={picked && picked !== "skipped" ? pickedStmt?.pipedTo : undefined}
          onClose={() => row.current?.focus()}
        />
      )}
    </Popover.Root>
  );
}

/**
 * Where a long line may wrap: never after a hyphen inside a word (`@assistant-ui`: a word joiner after it), and after a
 * path's `/` as well as at spaces (a zero-width space after it); `overflow-wrap: anywhere` (COMMAND) breaks a token
 * only when nothing else fits. Both marks are invisible and left out wherever the text's columns are counted (plain).
 */
const HINT = /[\u200B\u2060]/g;
const plain = (text: string) => text.replace(HINT, "");
function breakHints(root: ShadowRoot) {
  for (const line of root.querySelectorAll("[data-line]")) {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? "";
      const hinted = text.replace(/([\w@.])-(?=[\w@])/g, "$1-\u2060").replace(/\/(?=[^\s\u200B/])/g, "/\u200B");
      if (hinted !== text) node.textContent = hinted;
    }
  }
}

/**
 * A soft-wrapped line's rest hangs 4 columns in from where its text starts (past its own indentation), so it never
 * reads as a line of its own; the line's first row stays where it was.
 */
const hang = (p: Piece) =>
  p.text
    .split("\n")
    .map((l, i) => {
      const at = /^ */.exec(l)![0].length + 4;
      return `[data-line="${i + 1}"] { padding-inline-start: ${at}ch !important; text-indent: -${at}ch; }`;
    })
    .join(" ");

/** Marks the tokens that make up each `<<'EOF'` on the piece's last line, by where it is on the line, for DELIMITER. */
function markDelimiter(root: ShadowRoot, opens: readonly { at: number; length: number }[]) {
  const line = [...root.querySelectorAll("[data-line]")].pop();
  if (!line) return;
  let offset = 0;
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const end = offset + plain(node.textContent ?? "").length;
    const span = node.parentElement;
    const inOpen = opens.some((open) => end > open.at && offset < open.at + open.length);
    if (span && span !== line && inOpen && plain(node.textContent ?? "").trim() && !span.hasAttribute("data-delimiter")) span.setAttribute("data-delimiter", "");
    offset = end;
  }
}

/** A heredoc's delimiter, `<<'EOF'` and its closing `EOF`: one muted pair, whatever the bash grammar made of them. */
const DELIMITER = "[data-delimiter] { color: var(--muted) !important; }";

/**
 * One piece of a command, highlighted. A heredoc's closing line is all delimiter; on the line that opens one, the
 * tokens that make up `<<'EOF'` are marked after Diffs draws them (again whenever it draws them again).
 */
/** The piece's lines that never ran (faded and struck through) or are read-only (faded until that statement or the bash icon is hovered). */
function marksOf(p: Piece, statements: Statement[]): string {
  const count = p.text.split("\n").length;
  const rules: string[] = [];
  statements.forEach((s, idx) => {
    const start = Math.max(s.line, p.from);
    const end = Math.min(s.endLine, p.from + count - 1);
    if (start > end) return;
    for (let g = start; g <= end; g++) {
      const lineNum = g - p.from + 1;
      if (s.ran === "skipped") {
        if (g === s.line) {
          rules.push(`[data-line="${lineNum}"] { opacity: 0.45; text-decoration: line-through; text-decoration-color: color-mix(in srgb, currentColor 60%, transparent); }`);
        }
      } else if (s.role === "read") {
        rules.push(`[data-line="${lineNum}"] { opacity: var(--st-all, var(--st-${idx}, 0.48)); transition: opacity 0.12s ease; }`);
      }
    }
  });
  return rules.join(" ");
}

const DIFF_CSS = `${CLEAR} pre, code { margin-block: 0; padding-block: 0; } code { display: block !important; overflow-x: hidden; scrollbar-width: none; } [data-gutter] { display: none !important; } [data-line] { padding-inline-start: 2ch !important; padding-inline-end: 0 !important; hyphens: none !important; word-break: normal !important; overflow-wrap: anywhere !important; }`;

function CommandPiece({ piece: p, marks }: { piece: Piece; marks?: string }) {
  const el = useRef<HTMLSpanElement>(null);
  const opensKey = p.opens?.map((open) => `${open.at}:${open.length}`).join(",");
  useLayoutEffect(() => {
    const host = el.current?.querySelector("diffs-container");
    if (!(host instanceof HTMLElement)) return;
    const opens = p.opens;
    const prepare = (root: ShadowRoot) => {
      if (opens) markDelimiter(root, opens);
      if (p.before === undefined) breakHints(root);
    };
    let observer: MutationObserver | undefined;
    const start = () => {
      const root = host.shadowRoot;
      if (!root) return false;
      prepare(root);
      observer = new MutationObserver(() => prepare(root));
      observer.observe(root, { childList: true, subtree: true });
      return true;
    };
    let frame = 0;
    const wait = () => {
      if (!start()) frame = requestAnimationFrame(wait);
    };
    wait();
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [opensKey, p.before]);
  const outer = p.body ? Math.max(0, (p.shift ?? 2) - 2) : 0;
  if (p.before !== undefined) {
    const afterText = writtenText(p);
    return (
      <span ref={el} className="shell-piece shell-diff" data-diff="" data-base={p.shift ?? 2} data-from={p.from} style={outer ? { marginInlineStart: `${outer}ch` } : undefined}>
        <MultiFileDiff
          oldFile={{ name: p.name, contents: p.before === "" ? "" : `${p.before.replace(/\n$/, "")}\n` }}
          newFile={{ name: p.name, contents: afterText === "" ? "" : `${afterText.replace(/\n$/, "")}\n` }}
          options={{
            theme: THEMES,
            diffStyle: "unified",
            diffIndicators: "none",
            disableFileHeader: true,
            disableLineNumbers: true,
            overflow: "wrap",
            unsafeCSS: DIFF_CSS,
          }}
        />
      </span>
    );
  }
  return (
    <span ref={el} className="shell-piece" data-base={p.body ? (p.shift ?? 2) : (p.shift ?? 0)} data-from={p.from} style={outer ? { marginInlineStart: `${outer}ch` } : undefined}>
      <File
        file={{ name: p.name, contents: p.text, lang: p.lang }}
        options={{
          theme: THEMES,
          disableFileHeader: true,
          disableLineNumbers: true,
          overflow: "wrap",
          unsafeCSS: `${COMMAND} ${shifted(p)} ${hang(p)} ${DELIMITER}${p.closes ? " [data-line] span { color: var(--muted) !important; }" : ""} ${marks ?? ""}`,
        }}
      />
    </span>
  );
}

function Call({ action, cwd }: { action: Action; cwd?: string }) {
  const { description } = actionLabel(action, cwd);
  return (
    <div className="call-one" data-failed={actionFailed(action) || undefined}>
      <Popover.Root>
        <Popover.Trigger asChild>
          <button type="button" className="call-open" aria-label={`${callTitle(action, cwd)}: show the response`}>
            {description && <span className="call-line">{description}</span>}
            <File
              file={{ name: "input.json", contents: JSON.stringify(action.arguments ?? {}, null, 2), lang: "json" }}
              options={{ theme: THEMES, disableFileHeader: true, disableLineNumbers: true, overflow: "wrap", unsafeCSS: CLEAR }}
            />
          </button>
        </Popover.Trigger>
        <Response action={action} cwd={cwd} />
      </Popover.Root>
    </div>
  );
}

function useLoaded<T>(load: (() => Promise<T>) | undefined): T | undefined {
  const [value, setValue] = useState<T>();
  useEffect(() => {
    let live = true;
    load?.().then((v) => live && setValue(v));
    return () => {
      live = false;
    };
  }, [load]);
  return value;
}

// Shiki, the themes, bash and JSON start loading with this module, beside the run; the tab draws when the grammars of
// the run's calls are in (useGrammars), so no call paints without its code.
const COMMON = ["bash", "json"];
void loadGrammars(COMMON);

/** Whether the theme and every grammar the run's calls draw in are loaded: bash, JSON, and each heredoc's file's. */
function useGrammars(document: TrajectoryDocument | undefined): boolean {
  const [ready, setReady] = useState<TrajectoryDocument>();
  useEffect(() => {
    if (!document) return;
    const langs = new Set(COMMON);
    for (const turn of turnsOf(document, undefined).turns) {
      if (turn.who !== "agent") continue;
      for (const part of turn.parts) {
        if (!("calls" in part)) continue;
        for (const action of part.calls) {
          const command = action.canonical?.shell_command?.command;
          for (const p of command ? pieces(fold(command).text) : []) langs.add(p.lang ?? getFiletypeFromFileName(p.name));
        }
      }
    }
    let live = true;
    void loadGrammars(langs).then(() => live && setReady(document));
    return () => {
      live = false;
    };
  }, [document]);
  return !!document && ready === document;
}

export default function Transcript({ prompt, trajectory, fileHref }: { prompt?: () => Promise<string>; trajectory?: () => Promise<TrajectoryDocument>; fileHref?: (path: string) => string | undefined }) {
  const asked = useLoaded(prompt);
  const document = useLoaded(trajectory);
  const drawn = useGrammars(document);
  // Until the run is read and its code can be drawn (a moment, and the gallery reads it ahead: app.tsx), the tab is its empty frame.
  if ((prompt && asked === undefined) || (trajectory && !drawn)) return <div className="transcript-scroll" />;
  const { turns, cwd } = turnsOf(document, asked);
  const model = document && modelOf(document);
  const firstAgent = turns.findIndex((t) => t.who === "agent");
  const totals = document && totalsLine(document);
  const failed = document?.trajectories[0]?.trajectory.status === "failed";
  return (
    <FileLinks.Provider value={fileHref}>
    <Fading>
      <ol className="transcript">
        {turns.map((turn, i) =>
          turn.who === "user" ? (
            <li key={i} className="turn user-turn" aria-label="Prompt">
              <Text text={turn.text} />
            </li>
          ) : (
            <li key={i} className="turn agent-turn" aria-label="Agent">
              {i === firstAgent && model && (
                <p className="agent-head">
                  <span className="avatar" aria-hidden="true">
                    {model.claude ? <ClaudeMark /> : "✳"}
                  </span>
                  <span className="agent-name">{model.name}</span>
                  {model.effort && <span className="agent-effort">· {model.effort}</span>}
                </p>
              )}
              {turn.parts.map((part, j) => (
                <Fragment key={j}>
                  {"text" in part ? (
                    <Block icon={<MessageIcon />}>
                      <Text text={part.text} />
                    </Block>
                  ) : "thought" in part ? (
                    <Block icon={<ThoughtIcon />}>
                      <Thought text={part.thought} />
                    </Block>
                  ) : (
                    <Calls calls={part.calls} cwd={cwd} />
                  )}
                </Fragment>
              ))}
            </li>
          ),
        )}
        {totals && (
          <li className="totals" aria-label="The run">
            <Block icon={<span className="end-mark" data-state={failed ? "failed" : "done"}>{failed ? <CrossIcon /> : <CheckIcon />}</span>}>{totals}</Block>
          </li>
        )}
      </ol>
    </Fading>
    </FileLinks.Provider>
  );
}

/** The tab's scroller: its content fades out at an edge it has more to scroll past (styles.css, a mask). */
function Fading({ children }: { children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const node = el.current;
    if (!node) return;
    const update = () => {
      node.dataset.above = String(node.scrollTop > 0);
      node.dataset.below = String(node.scrollTop + node.clientHeight < node.scrollHeight - 1);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const child of node.children) observer.observe(child);
    return () => {
      node.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, []);
  return (
    <div ref={el} className="transcript-scroll">
      {children}
    </div>
  );
}
