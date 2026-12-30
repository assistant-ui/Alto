#!/usr/bin/env node
// Every line the CLI prints that names one of the Board's commands names it through cmd() (packages/cli/src/edition.ts):
// here `board <command>` is `alto <command>` or `alto board <command>`, and the Board CLI (assistant-ui/inbox), which
// runs a copy of this code, says `board <command>`. This refuses a string in packages/cli/src (not edition.ts, not a
// *HELP text, which is the Board module's own manual) that says `board <command>` for a command of the CLI's, unless
// it spells out `alto board <command>`. --fix rewrites each through cmd(). The pre-push hook runs it.
//   node scripts/checks/cli-hints.mjs [--fix]
import { readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const src = join(import.meta.dirname, "../../packages/cli/src");
// Oxc's parser, as Vite's rolldown carries it: TypeScript to an ESTree, with each node's offsets.
const { parseAst } = createRequire(realpathSync(join(import.meta.dirname, "../../node_modules/vite/package.json")))("rolldown/parseAst");
const fix = process.argv.includes("--fix");

// The CLI's commands: each `case "<word>":` of its own dispatch (cli.ts), and the tools a board serves it.
const cli = readFileSync(join(src, "cli.ts"), "utf8");
const COMMANDS = new Set([...cli.matchAll(/case "([a-z][a-z-]*)":/g)].map((m) => m[1]));
for (const w of "add show tasks note step setup takeover capabilities finish start claim release edit block answer snooze search assign review feedback move".split(" ")) COMMANDS.add(w);
const NAMED = /(?<![\w$.@/-]|alto )board ([a-z][a-z-]*)\b(?!'s|-)/g;
// Some commands are nouns too: "the board channel", "a list of board events" are words, not commands. Those count only
// in backticks, or as a line's own name before a colon (board channel: …).
const NOUNS = new Set(["channel", "events"]);
const counts = (c, text, at) => COMMANDS.has(c) && (!NOUNS.has(c) || text[at - 1] === "`" || text[at + 6 + c.length] === ":");
const named = (text) => [...text.matchAll(NAMED)].filter((m) => counts(m[1], text, m.index));

let found = 0;
for (const file of readdirSync(src).filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts") && f !== "edition.ts")) {
  const path = join(src, file);
  const text = readFileSync(path, "utf8");
  const edits = [];
  const lineOf = (at) => text.slice(0, at).split("\n").length;
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) return node.forEach(visit);
    if (node.type === "VariableDeclarator" && node.id?.type === "Identifier" && /HELP$/.test(node.id.name)) return;
    if (node.type === "ImportDeclaration" || node.type === "ExportAllDeclaration" || (node.type === "ExportNamedDeclaration" && node.source)) return;
    const string = node.type === "Literal" && typeof node.value === "string";
    const quasi = node.type === "TemplateElement";
    if ((string || quasi) && named(string ? node.value : node.value.raw).length) {
      found++;
      const c = named(string ? node.value : node.value.raw)[0][1];
      if (!fix) console.error(`packages/cli/src/${file}:${lineOf(node.start)}: names "board ${c}": use cmd("${c} …") (edition.ts)`);
      const raw = text.slice(node.start, node.end);
      const out = string
        ? "`" + node.value.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${").replace(NAMED, (w, k, at, all) => (counts(k, all, at) ? `\${cmd("${k}")}` : w)) + "`"
        : raw.replace(NAMED, (w, k, at, all) => (counts(k, all, at) ? `\${cmd("${k}")}` : w));
      edits.push([node.start, node.end, out]);
      return;
    }
    for (const [k, v] of Object.entries(node)) if (k !== "type" && k !== "start" && k !== "end" && v && typeof v === "object") visit(v);
  };
  visit(parseAst(text, { lang: "ts" }));
  if (fix && edits.length) {
    let next = text;
    for (const [from, to, out] of edits.sort((a, b) => b[0] - a[0])) next = next.slice(0, from) + out + next.slice(to);
    if (!/import \{[^}]*\bcmd\b[^}]*\} from "\.\/edition\.ts"/.test(next)) {
      const m = /import \{([^}]*)\} from "\.\/edition\.ts";/.exec(next);
      next = m ? next.replace(m[0], `import { ${[...m[1].split(",").map((s) => s.trim()).filter(Boolean), "cmd"].join(", ")} } from "./edition.ts";`) : next.replace(/\nimport /, '\nimport { cmd } from "./edition.ts";\nimport ');
    }
    writeFileSync(path, next);
  }
}
if (found && !fix) {
  console.error(`cli-hints: ${found} string(s) name a board command outside cmd(). node scripts/checks/cli-hints.mjs --fix rewrites them.`);
  process.exit(1);
}
if (fix) console.log(`cli-hints: rewrote ${found} string(s) through cmd().`);
