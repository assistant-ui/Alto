// node scripts/checks/doc-comments.mjs <from> <to>: no file changed since <from> has two doc comments in a row at <to>.
// The first of two describes something else: what was put between a comment and its subject took the subject away. Two that
// describe one thing are one comment. Not meant: a file's own comment at its top, a blank line below it, and a second
// comment that starts with a parameter's name (`path`: …).
import { execFileSync } from "node:child_process";
import { filesAt, readSources } from "./commit-files.mjs";

const [from = "HEAD~1", to = "HEAD"] = process.argv.slice(2);
const maxBuffer = 256 << 20;
/** A new branch or a first push has nothing to compare with. */
if (/^0+$/.test(from)) process.exit(0);
const changed = execFileSync("git", ["diff", "--name-only", "-z", "--diff-filter=d", from, to, "--", "*.[jt]s", "*.[cm][jt]s", "*.[jt]sx"], { encoding: "utf8", maxBuffer }).split("\0").filter(Boolean);
if (!changed.length) process.exit(0);

const { parseSync } = await import("vite");
for (const [file, source] of readSources(filesAt(to, [], maxBuffer), changed, maxBuffer)) {
  if (source.startsWith("// A copy of assistant-ui/")) continue;
  const docs = parseSync(file, source).comments.filter((c) => c.type === "Block" && c.value.startsWith("*"));
  for (const [i, second] of docs.entries()) {
    const first = docs[i - 1];
    const between = first && source.slice(first.end, second.start);
    if (between === undefined || between.trim() || /^\*[\s*]*`\w+`(?:, `\w+`)*:/.test(second.value)) continue;
    if (/\n\s*\n/.test(between) && !source.slice(0, first.start).trim()) continue;
    console.error(`${file}:${source.slice(0, first.start).split("\n").length} is a doc comment with another right below it.`);
    process.exitCode = 1;
  }
}
if (process.exitCode) console.error("doc-comments: move each back above what it describes, or make the two one comment. Then reread it against the code it stands on now: nobody has kept it true meanwhile.");
