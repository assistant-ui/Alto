// Pure text, rule, reason, note and code-binding validators for Blueprints, and the Refusal error they throw.
import { cut } from "../../../../packages/protocol/src/cut";
import { MAX_NOTE, MAX_RULE } from "../../shared/limits";

/** Technical caps, so a runaway agent can't fill the file. A blueprint is meant to be short; this is far past that. */
const MAX_TEXT = 100_000;
const MAX_REASON = 200;
const MAX_BY = 60;
const MAX_REPOS = 10;
const MAX_PATHS = 50;

export const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** A line that names itself a constraint (a list item too): how constraints were written before they were records. */
export const CONSTRAINT_LINE = /^[ \t]*(?:[-*+][ \t]+)?Constraint:[ \t]+(.*)$/gm;

export const REPO = /^[\w.-]{1,100}\/[\w.-]{1,100}$/;
const PATH = /^[\w.@+*\-/]{1,300}$/;

export interface Source {
  /** owner/name on GitHub. */
  repo: string;
  /** Paths in it: folders or files. */
  paths: string[];
}

/** A refusal with its HTTP status and a code a client can act on. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export const refuse = (status: number, code: string, message: string): never => {
  throw new Refusal(status, code, message);
};

/** A text as kept: one newline style, no trailing space at line ends, one final newline. */
export const tidy = (text: string) =>
  `${text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+$/, ""))
    .join("\n")
    .replace(/^\n+/, "")
    .replace(/\n+$/, "")}\n`;

/** The first `# ` heading; a closing run of #s goes only after a space (`# Build C#` keeps its #). */
export const titleOf = (text: string): string | undefined => /^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/m.exec(text)?.[1]?.trim() || undefined;

/** A blueprint's id from its title: lowercase words and dashes. */
export const idOf = (title: string) =>
  title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/[^a-z0-9-]/g, "")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "");

export const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Who an agent says it is: a short name on one line ("gardener", "nom"). */
export function byOf(v: unknown, fallback: string): string {
  const s = typeof v === "string" ? oneLine(v).replace(/[\p{Cc}\p{Cf}]/gu, "") : "";
  return cut(s || fallback, MAX_BY);
}

export function textOf(v: unknown): string {
  if (typeof v !== "string" || !v.trim()) refuse(400, "empty", "Send the blueprint's whole text.");
  const text = tidy(v as string);
  if (text.length > MAX_TEXT) refuse(413, "too-big", `A blueprint is at most ${MAX_TEXT.toLocaleString("en-US")} characters, and it should be far shorter.`);
  if (new RegExp(CONSTRAINT_LINE.source, "m").test(text))
    refuse(400, "constraint-line", "A constraint is never a line of a blueprint's text: it is a record in the blueprint's constraints list, and only the owner makes one. Take the Constraint: line out, and propose the constraint on its own (propose_constraint, POST /constraints).");
  return text;
}

/** A constraint's rule: one line. */
export function ruleOf(v: unknown): string {
  const rule = typeof v === "string" ? oneLine(v) : "";
  if (!rule) refuse(400, "empty", "Write the constraint: one rule, in a line.");
  if (rule.length > MAX_RULE) refuse(400, "too-long", `A constraint is one rule of at most ${MAX_RULE} characters.`);
  return rule;
}

export function reasonOf(v: unknown): string {
  const reason = typeof v === "string" ? oneLine(v) : "";
  if (!reason) refuse(400, "no-reason", "Say why in one line (reason): the owner reads it next to the change.");
  if (reason.length > MAX_REASON) refuse(400, "bad-reason", `A reason is one line of at most ${MAX_REASON} characters.`);
  return reason;
}

export function noteOf(v: unknown, what: string): string {
  const text = typeof v === "string" ? v.trim() : "";
  if (!text) refuse(400, "empty", `Write the ${what}.`);
  if (text.length > MAX_NOTE) refuse(400, "too-long", `A ${what} is at most ${MAX_NOTE} characters.`);
  return text;
}

/** The code a blueprint describes, as an agent sends it: repositories on GitHub and paths in each. */
export function codeOf(v: unknown): Source[] {
  if (!Array.isArray(v) || v.length > MAX_REPOS) refuse(400, "bad-code", `code is a list of up to ${MAX_REPOS} { repo: "owner/name", paths: [...] } (an empty list unbinds it).`);
  return (v as unknown[]).map((s) => {
    const o = (s ?? {}) as { repo?: unknown; paths?: unknown };
    const repo = typeof o.repo === "string" ? o.repo.trim() : "";
    if (!REPO.test(repo)) refuse(400, "bad-code", `A repo is owner/name on GitHub ("assistant-ui/alto"), not "${String(o.repo).slice(0, 100)}".`);
    const paths = Array.isArray(o.paths) ? o.paths.map((p) => (typeof p === "string" ? p.trim().replace(/^\.?\//, "") : "")) : [];
    if (!paths.length || paths.length > MAX_PATHS || paths.some((p) => !PATH.test(p) || p.split("/").includes(".."))) refuse(400, "bad-code", `${repo}'s paths are 1 to ${MAX_PATHS} folders or files from its root (apps/harvest).`);
    return { repo, paths };
  });
}

/** What a constraint's change reads as in a diff: its rule as a line of text. */
export const ruleText = (rule: string) => (rule ? `${rule}\n` : "");

/** What the list shows under each blueprint, on one line: its Goal, else the first paragraph after the title. */
export function summaryOf(text: string): string {
  const goal = /^Goal:[ \t]+(.+)$/m.exec(text)?.[1];
  if (goal) return clip(plain(goal));
  for (const block of text.split(/\n\s*\n/)) {
    const b = block.trim();
    if (!b || b.startsWith("#") || b.startsWith("```")) continue;
    if (b.split("\n").every((l) => /^[A-Z][\w /-]{0,30}:\s/.test(l))) continue;
    return clip(plain(b.replace(/^[-*+]\s+/gm, "")));
  }
  return "";
}

// Code, bold and italics. The marks of a name (`read_blueprint`) or a path (`src/**/*.ts`) aren't any.
// No star opens after a slash where a path goes on or ends (before `.`, `/`, `{`, `-`, a space, a comma, a closing bracket or quote).
const MARKED = /(`+)(.+?)\1|(?<!\*|\/(?=\*+(?:[\s.\/{},;?!)\]|>-]|["':](?![\p{L}\p{N}])|$)))(\*{1,3})(?![\s*])(.+?)(?<![\s*])\3(?!\*)|\b_([^_\s][^_]*)_\b/gu;
const unmarked = (line: string): string => line.replace(MARKED, (_all, _ticks, code, _stars, strong, slanted) => code ?? unmarked(strong ?? slanted));
/** A text's words on one line, without their marks; only its start, as that is all clip keeps. */
const plain = (text: string) => unmarked(oneLine(text).slice(0, 1000));

const clip = (line: string) => (line.length > 200 ? `${cut(line, 199)}…` : line);
