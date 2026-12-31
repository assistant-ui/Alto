// node scripts/checks/quoted-names.mjs [<commit>]: no name is put between quotation marks by hand in the dashboard. An app, a file or
// another person may have chosen it, with a mark in it that ends the quotation, so that the rest reads as Alto's own words.
// In what is drawn it is <QuotedName> (components/file-name.tsx), in a plain string quotedName (packages/protocol/src/shown-name.ts).
import { filesAt, readSources } from "./commit-files.mjs";

const files = filesAt(process.argv[2] ?? "HEAD", ["workers/dashboard/src"], 8 << 20);
/** An opening mark, and then a value: “{name}, “${name}. */
const BY_HAND = /[“”„«]\s*\$?\{/;
/** A value between straight marks, "${name}", or in what is drawn "{name}". No attribute's or selector's, which has = before it. */
const STRAIGHT = /(?<!=)"\$\{[^}"]+\}"/;
const DRAWN = /(?<!=)"\{[^}"`]+\}"/;

for (const [file, text] of readSources(files, [...files.keys()].filter((f) => /\.tsx?$/.test(f)), 256 << 20)) {
  text.split("\n").forEach((line, i) => {
    if (/^\s*(?:\/\/|\/?\*)/.test(line) || !(BY_HAND.test(line) || STRAIGHT.test(line) || (file.endsWith(".tsx") && DRAWN.test(line)))) return;
    console.error(`${file}:${i + 1}: ${line.trim().slice(0, 160)}`);
    process.exitCode = 1;
  });
}
if (process.exitCode) console.error("quoted-names: put a name between quotation marks with <QuotedName>, or quotedName() in a plain string.");
