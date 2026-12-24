#!/usr/bin/env node
// Writes workers/dashboard/src/lib/lookalikes.ts: the characters an eye takes for a letter of "Alto", for shown-name.ts's
// "(not by Alto)". Run `node scripts/lookalikes.mjs [Unicode version]` for a new Unicode version, and commit what it writes.
//
// They come from Unicode's confusables.txt (UTS #39): every single character it maps to A, L, T or O in either case,
// accents aside. Two kinds are left out: what normalizing (NFKD) turns into another character, since shown-name.ts does
// that first, and dashes, which it maps to l but which stand between words ("A—to Z"). MORE has what the file lacks.
import { writeFileSync } from "node:fs";

const version = process.argv[2] ?? "18.0.0";
const url = `https://www.unicode.org/Public/${version}/security/confusables.txt`;
const OUT = new URL("../workers/dashboard/src/lib/lookalikes.ts", import.meta.url);
/** Small capitals, Λ as an A without its bar, and the i without its dot. */
const MORE = { a: "ᴀΛ", l: "ʟı", t: "ᴛ", o: "" };

const res = await fetch(url);
if (!res.ok) throw new Error(`${url} answered ${res.status}.`);
const found = Object.fromEntries(Object.entries(MORE).map(([to, more]) => [to, new Set(more)]));
const text = (hex) => String.fromCodePoint(...hex.trim().split(/\s+/).map((h) => parseInt(h, 16)));
for (const line of (await res.text()).split("\n")) {
  const m = /^\uFEFF?([0-9A-F]+)\s*;\s*([0-9A-F ]+?)\s*;/.exec(line);
  if (!m) continue;
  const from = text(m[1]);
  const to = text(m[2]).normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  if (found[to] && from.normalize("NFKD") === from && from.toLowerCase() !== to && !/\p{Pd}|\p{M}/u.test(from)) found[to].add(from);
}
// A capital's small letter too (т, of Т): people write either. Not an ASCII one: I reads as l, and i doesn't.
for (const set of Object.values(found)) for (const c of [...set]) if (c.toLowerCase() > "\x7f" && [...c.toLowerCase()].length === 1) set.add(c.toLowerCase());
const escaped = (c) => (/^[!-~]$/.test(c) ? c : `\\u{${c.codePointAt(0).toString(16)}}`);
const lines = Object.entries(found).map(([to, set]) => `  ${to}: "${[...set].sort((a, b) => a.codePointAt(0) - b.codePointAt(0)).map(escaped).join("")}",`);
writeFileSync(OUT, `// Written by scripts/lookalikes.mjs from Unicode ${version}'s confusables.txt. Don't edit it: run the script.
/** The characters drawn like each letter of "Alto", capital or small. */
export const LOOKALIKES = {
${lines.join("\n")}
};
`);
console.log(Object.entries(found).map(([to, s]) => `${to} ${s.size}`).join(", "));
