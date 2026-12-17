// Bakeoff's record of each shell command a Claude Code run ran (apps/bakeoff/runner/commands.bash), onto the Bash calls
// of an ATIF document. Claude Code keeps a call's overall result and output only; Bakeoff's run has, beside its session
// files, bakeoff/commands.jsonl (a line per simple command as it starts, with the status as it stands then) and
// bakeoff/out/<call>.txt (the call's output, stdout and stderr together, as the shell wrote it). Each Bash action they
// match gets an extension:
//
//   action.extensions["com.assistant-ui.bakeoff"] = { commands: [{ text, exit_code?, output?, truncated?, start_time, end_time? }] }
//
// The extension's namespace is Bakeoff's (ATIF keeps a producer's own fields under `extensions`, by namespace); the
// action's core fields stay Claude Code's. One entry per simple command bash ran, in the order they started: a loop's
// body each time round, a subshell's and a $( )'s too (not a shell function's insides: its call is the command).
// `text` is bash's own text of it (its words as written, bash's spacing around redirections, `>&2` as `1>&2`; a
// heredoc's body after a newline). `exit_code` is left out where the record can't tell it: the command's last
// pipeline's elements but its last, a pipeline's middle when another element was a compound command, the last command
// of a pipeline element's subshell or of a $( ), and what ran after the agent turned on xtrace or set a trap (the record
// stops there). `output` is what the call's output grew by from the command's start to the next command's (a
// pipeline's is its last element's; a background job's lands on whatever runs then), at most OUTPUT_MAX bytes of it,
// `truncated` when cut there or where the record's copy of the call's output stops (its first 256 KB, up to its first
// byte that isn't UTF-8). A call is matched by its command's text, which the record keeps.
import type { Action, AtifTrajectoriesDocument } from "atif-ui/atif";

export const BAKEOFF_NAMESPACE = "com.assistant-ui.bakeoff";
const LOG = "bakeoff/commands.jsonl";
const OUTPUT_MAX = 64 * 1024;
/** How much of a call's command the record keeps (commands.bash). */
const CALL_MAX = 65536;

export interface BakeoffCommand {
  text: string;
  exit_code?: number;
  output?: string;
  truncated?: true;
  start_time: string;
  end_time?: string;
}

type Rec = { k: string; p: number; t: number; n?: number; o?: number; r?: "f" | "m" | "l"; f?: number; same?: 1; s?: number; ps?: number[]; c?: string; call?: string; end?: 1 };

/** A command's text as bash quoted it in `eval '<command>' < /dev/null` (Claude Code's), unquoted. */
function unquote(call: string): string | undefined {
  if (!call.startsWith("eval ")) return undefined;
  const q = call.slice(5).replace(/ < \/dev\/null$/, "");
  let out = "";
  for (let i = 0; i < q.length; ) {
    const ch = q[i]!;
    if (ch === "'") {
      const end = q.indexOf("'", i + 1);
      out += q.slice(i + 1, end < 0 ? q.length : end);
      i = end < 0 ? q.length : end + 1;
    } else if (ch === '"') {
      i++;
      while (i < q.length && q[i] !== '"') {
        if (q[i] === "\\" && i + 1 < q.length && '$`"\\\n'.includes(q[i + 1]!)) i++;
        out += q[i++];
      }
      i++;
    } else if (ch === "\\" && i + 1 < q.length) {
      out += q[i + 1];
      i += 2;
    } else {
      out += ch;
      i++;
    }
  }
  return out;
}

const iso = (t: number) => new Date(Math.round(t * 1000)).toISOString();
/** Text that holds a command substitution or a process substitution: a subshell bash starts while running it. */
const substitutes = (text: string) => /\$\(|`|[<>]\(/.test(text);

interface Cmd {
  rec: Rec;
  out: BakeoffCommand;
}

/** One call's commands, from its lines in the order they were written. */
function commandsOf(recs: Rec[], output: Uint8Array | undefined): BakeoffCommand[] {
  const cmds: Cmd[] = [];
  /** Per process: the commands whose status the next status it reports settles (a pipeline's, together). */
  const procs = new Map<number, { group: Cmd[]; spoiled: boolean; child?: number }>();
  const proc = (p: number) => procs.get(p) ?? procs.set(p, { group: [], spoiled: false }).get(p)!;
  const settle = (group: Cmd[], s: number | undefined, ps: number[] | undefined, t: number, spoiled = false) => {
    const n = ps?.length ?? 0;
    group.forEach((c, i) => {
      c.out.end_time = iso(t);
      if (spoiled || s === undefined) return;
      let code: number | undefined;
      // One command: the status (PIPESTATUS can be an earlier command's, after a builtin like exit).
      if (group.length === 1) code = s;
      // A pipeline: its statuses in order, or, when it had compound elements, its first's and its last's. A
      // PIPESTATUS of one is a later command's (an eval's around it): the last's is the status still.
      else if (n === group.length) code = ps![i];
      else if (n === 1) code = c.rec.r === "l" ? s : undefined;
      else if (c.rec.r === "f") code = ps![0];
      else if (c.rec.r === "l") code = ps![n - 1];
      if (code !== undefined) c.out.exit_code = code;
    });
  };
  /** A process's status as it stands now: it settles what it had going, and a subshell of its own that just ended. */
  const report = (p: number, r: Rec) => {
    const st = proc(p);
    if (st.child !== undefined) {
      // The `( … )` it ran ended with its last command's status.
      const child = procs.get(st.child);
      if (child?.group.length === 1) settle(child.group, child.spoiled ? undefined : r.s, r.s === undefined ? undefined : [r.s], r.t);
      else if (child) settle(child.group, undefined, undefined, r.t);
      if (child) child.group = [];
      st.child = undefined;
    }
    settle(st.group, r.s, r.ps, r.t, st.spoiled);
    st.group = [];
    st.spoiled = false;
  };
  /** Processes a command substitution started: what they write goes to the command that holds them, not the output. */
  const inner = new Set<number>();
  for (const r of recs) {
    if (r.call !== undefined) continue;
    if (r.end) {
      report(r.p, r);
      continue;
    }
    if (r.c === undefined) continue;
    if (r.f !== undefined) {
      // A subshell's first command: its parent's last status, as it inherited it, settles the parent's commands only
      // when this is a `( … )` of its own; a pipeline's element or a $( ) runs while they still do.
      const parent = proc(r.f);
      const last = parent.group.at(-1)?.rec;
      if (inner.has(r.f)) inner.add(r.p);
      // A pipeline's element that is a shell function (Claude Code's grep) runs in a subshell, where the trap sees it
      // start again.
      if (!r.same && last?.c === r.c) continue;
      if (r.same) {
        report(r.f, r);
        parent.child = r.p;
      } else if (last && !["f", "m"].includes(last.r ?? "")) {
        if (substitutes(last.c ?? "")) inner.add(r.p);
        else parent.spoiled = true;
      }
    }
    const st = proc(r.p);
    const cmd: Cmd = { rec: r, out: { text: r.c, start_time: iso(r.t) } };
    // The next element of the pipeline the process is starting: its statuses come together, at its end.
    if ((r.r === "m" || r.r === "l") && ["f", "m"].includes(st.group.at(-1)?.rec.r ?? "")) st.group.push(cmd);
    else {
      if (r.f === undefined) report(r.p, r);
      st.group = [cmd];
    }
    cmds.push(cmd);
  }
  // Each command's output: the bytes the call's output grew by from its start to the next command's start (the
  // offsets are byte offsets in the output file, which the copy keeps byte for byte, up to where it stops), each
  // boundary moved back to the start of the UTF-8 character it falls in, so neighbours share no character.
  if (output) {
    const decoder = new TextDecoder();
    /** The start of the character byte `at` is in (a UTF-8 continuation byte is 10xxxxxx). */
    const char = (at: number) => {
      while (at > 0 && at < output.length && (output[at]! & 0xc0) === 0x80) at--;
      return at;
    };
    const ends = new Map<Rec, number>();
    let next: number | undefined;
    for (let i = recs.length - 1; i >= 0; i--) {
      const o = recs[i]!.o;
      if (o === undefined || inner.has(recs[i]!.p)) continue;
      if (next !== undefined) ends.set(recs[i]!, next);
      next = Math.min(next ?? o, o);
    }
    for (const c of cmds) {
      if (c.rec.o === undefined || inner.has(c.rec.p)) continue;
      // A command with no later offset ran to the end of what the call wrote, which the copy may not hold all of.
      const end = ends.get(c.rec);
      const start = char(Math.min(c.rec.o, output.length));
      let stop = char(Math.min(end ?? output.length, output.length, start + OUTPUT_MAX));
      if (stop < start) stop = start;
      if (end === undefined || (end > c.rec.o && end > stop)) c.out.truncated = true;
      if (stop > start) c.out.output = decoder.decode(output.subarray(start, stop));
    }
  }
  return cmds.map((c) => c.out);
}

/**
 * Puts each Bash call's commands (the extension above) on the document's actions, from a Bakeoff run's files when
 * they hold the record; a document without one is left as it was.
 */
export function addBakeoffCommands(doc: AtifTrajectoriesDocument, files: ReadonlyMap<string, string>): void {
  const log = files.get(LOG);
  if (!log) return;
  const calls = new Map<string, Rec[]>();
  for (const line of log.split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line) as Rec;
      if (typeof r.k === "string") (calls.get(r.k) ?? calls.set(r.k, []).get(r.k)!).push(r);
    } catch {
      // A line cut short (the run was stopped as it wrote it).
    }
  }
  const unmatched = [...calls.entries()].map(([k, recs]) => ({ k, recs, head: recs.find((r) => r.call !== undefined) })).filter((c) => c.head);
  const bash: Action[] = doc.trajectories.flatMap((t) => t.steps.flatMap((s) => s.actions ?? [])).filter((a) => a.canonical?.shell_command && a.name === "Bash");
  for (const action of bash) {
    const command = action.canonical!.shell_command!.command;
    const after = action.start_time ? Date.parse(action.start_time) / 1000 - 5 : -Infinity;
    // The first call since the action started whose command is this one (of a long one, the record keeps the start;
    // Claude Code may run it after a `cd` back to where the session started, which is then its first command).
    const same = (call: string) => {
      const text = unquote(call)?.replace(/^cd (?:'[^']*'|[^\s;&|'"]+) && /, "");
      return text !== undefined && (text === command || (call.length >= CALL_MAX && command.startsWith(text)));
    };
    const i = unmatched.findIndex(({ head }) => head!.t >= after && (same(head!.call!) || unquote(head!.call!) === command));
    if (i < 0) continue;
    const [{ k, recs }] = unmatched.splice(i, 1);
    const out = files.get(`bakeoff/out/${k}.txt`);
    const commands = commandsOf(recs, out === undefined ? undefined : new TextEncoder().encode(out));
    if (commands.length) ((action.extensions ??= {})[BAKEOFF_NAMESPACE] ??= {}).commands = commands;
  }
}
