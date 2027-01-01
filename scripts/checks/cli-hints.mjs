#!/usr/bin/env node
// Every line the CLI prints that names one of Inbox's commands names it through cmd() (packages/cli/src/edition.ts):
// `alto <command>` or `alto inbox <command>`. This refuses a string in packages/cli/src (not edition.ts, not a
// *HELP text, which is the Inbox module's own manual) that says `board <command>` for a command of the CLI's, unless
// it spells out `alto inbox <command>`. --fix rewrites each through cmd(). The pre-push hook runs it.
//   node scripts/checks/cli-hints.mjs [--fix]
import { readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, relative } from "node:path";

const src = join(import.meta.dirname, "../../packages/cli/src");
// Oxc's parser, as Vite's rolldown carries it: TypeScript to an ESTree, with each node's offsets.
const { parseAst } = createRequire(realpathSync(join(import.meta.dirname, "../../node_modules/vite/package.json")))("rolldown/parseAst");
const fix = process.argv.includes("--fix");

// A command may be named through cmd() in a different file. Collect those names and the dispatch cases before checking
// any strings. These are the inboxes' tools, which the CLI's code doesn't list.
const COMMANDS = new Set("show log thread note start finish claim ack watch unwatch move edit ending snooze rank step run <command>".split(" "));
const NAMED = /(?<![\w$.@/-])(?:alto )?board ([a-z][a-z-]*|<command>)(?!'s|[\w-])/g;
// Some commands are nouns too: "the board channel", "a list of board events" are words, not commands. Those count only
// in backticks, or as a line's own name before a colon (board channel: …).
const NOUNS = new Set(["channel", "events"]);
const counts = (c, text, at) => COMMANDS.has(c) && (!NOUNS.has(c) || text[at - 1] === "`" || text[at + 6 + c.length] === ":");
const named = (text) => [...text.matchAll(NAMED)].find((m) => counts(m[1], text, m.index));

const sources = [];
for (const file of readdirSync(src, { recursive: true })) {
  if (!file.endsWith(".ts") || file.endsWith(".test.ts") || file === "edition.ts") continue;
  const path = join(src, file);
  const text = readFileSync(path, "utf8");
  const tree = parseAst(text, { lang: "ts" });
  const strings = [];
  const visit = (node, help = false) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach((child) => visit(child, help));
    if (node.type === "VariableDeclarator" && node.id.name?.endsWith("HELP")) help = true;
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || (node.type === "ExportNamedDeclaration" && node.source)) return;
    if (file === "cli.ts" && node.type === "SwitchCase" && typeof node.test?.value === "string")
      COMMANDS.add(node.test.value);
    if (node.type === "CallExpression" && node.callee.name === "cmd") {
      const arg = node.arguments[0];
      const head = arg?.type === "TemplateLiteral" ? arg.quasis[0] : undefined;
      const line = head ? head.value.cooked : arg?.value;
      // In a template the first word must be complete before the first interpolation.
      if (typeof line === "string" && (!head || head.tail || /\s/.test(line)))
        COMMANDS.add(line.split(/\s/, 1)[0]);
    }
    if (node.type === "Literal" || node.type === "TemplateElement") {
      const value = node.type === "Literal" ? node.value : node.value.raw;
      if (!help && typeof value === "string" && value.includes("board "))
        strings.push({ node, value });
      return;
    }
    for (const v of Object.values(node)) if (v && typeof v === "object") visit(v, help);
  };
  visit(tree);
  if (strings.length) {
    const imports = tree.body.filter((node) => node.type === "ImportDeclaration");
    sources.push({ file, path, text, strings, imports });
  }
}

let found = 0;
for (const { file, path, text, strings, imports } of sources) {
  const edits = [];
  const lineOf = (at) => text.slice(0, at).split("\n").length;
  for (const { node, value } of strings) {
    const match = named(value);
    if (match) {
      found++;
      const c = match[1];
      if (!fix) console.error(`packages/cli/src/${file}:${lineOf(node.start)}: names "board ${c}": use cmd("${c} …") (edition.ts)`);
      const raw = text.slice(node.start, node.end);
      const out = node.type === "Literal"
        ? "`" + node.value.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${").replace(NAMED, (w, k, at, all) => (counts(k, all, at) ? `\${cmd("${k}")}` : w)) + "`"
        : raw.replace(NAMED, (w, k, at, all) => (counts(k, all, at) ? `\${cmd("${k}")}` : w));
      edits.push([node.start, node.end, out]);
    }
  }
  if (fix && edits.length) {
    const rel = relative(dirname(path), join(src, "edition.ts")).replaceAll("\\", "/");
    const edition = rel.startsWith(".") ? rel : `./${rel}`;
    const existing = imports.find(
      (node) => node.source.value === edition && node.importKind !== "type",
    );
    if (!existing?.specifiers.some((s) => s.local.name === "cmd")) {
      const last = existing?.specifiers.findLast((s) => s.type === "ImportSpecifier");
      const at = imports[0]?.start ?? 0;
      edits.push(
        last ? [last.end, last.end, ", cmd"] : [at, at, `import { cmd } from "${edition}";\n`],
      );
    }
    let next = text;
    for (const [from, to, out] of edits.sort((a, b) => b[0] - a[0])) next = next.slice(0, from) + out + next.slice(to);
    writeFileSync(path, next);
  }
}
if (found && !fix) {
  console.error(`cli-hints: ${found} string(s) name a board command outside cmd(). node scripts/checks/cli-hints.mjs --fix rewrites them.`);
  process.exit(1);
}
if (fix) console.log(`cli-hints: rewrote ${found} string(s) through cmd().`);

// A name that is gone from the CLI, its docs or its pages in the guide (after --fix: what it can't rewrite).
const root = join(import.meta.dirname, "../..");
const removed =
  /\balto\s+board\b|`board`\s+(?:commands?|shortcut|CLI)\b|`board\s+(?=([^\s`]+)(?:\s[^`]*)?`)/g;
for (const dir of ["packages/cli/src", "packages/cli/docs", "apps/examples/gallery/docs/06-developer-tools", "apps/examples/gallery/api/05-cli"])
  for (const file of readdirSync(join(root, dir), { recursive: true })) {
    if (!/\.(ts|md)$/.test(file)) continue;
    const path = join(root, dir, file);
    // Read across wrapped comments, keeping the newlines so the report points to the start of the command.
    const text = readFileSync(path, "utf8").replace(/\n[ \t]*(?:\*|\/\/)[ \t]*/g, "\n");
    const lines = new Map();
    for (const match of text.matchAll(removed)) {
      if (match[1] && !COMMANDS.has(match[1])) continue;
      // join.ts names the separate Board CLI that started the session.
      if (path === join(src, "join.ts") && text.startsWith("`board agent`", match.index)) continue;
      lines.set(text.slice(0, match.index).split("\n").length, match[1] ?? "<command>");
    }
    for (const [line, command] of lines) {
      console.error(`${dir}/${file}:${line}: names board: use alto inbox ${command}`);
      process.exitCode = 1;
    }
  }
