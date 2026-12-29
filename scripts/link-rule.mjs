#!/usr/bin/env node
// What a link that anyone wrote may open in Alto, for the apps around it, from the shell's own lists
// (workers/dashboard/src/shell/shell-paths.ts linkedPage, handles.ts), so there is one list.
//
//   node scripts/link-rule.mjs <file.swift>   the iPhone apps' (apps/ios/Shared/linked.swift reads it). XcodeGen runs this
//                                             as it makes either project (project.yml preGenCommand); it isn't committed.
//   node scripts/link-rule.mjs                as JSON, for Alto for Mac, in assistant-ui/harness-sdk:
//                                             apps/alto-desktop/src/alto-links.json. Copy it there when a list changes.
import { writeFileSync } from "node:fs";
import { HANDLE_RE, RESERVED } from "../workers/dashboard/src/lib/handles.ts";
import { LINKED, SHELL_PAGES } from "../workers/dashboard/src/shell/shell-paths.ts";

const rule = { linked: LINKED, pages: SHELL_PAGES, reserved: [...RESERVED].sort(), handle: HANDLE_RE.source };
const [file] = process.argv.slice(2);
if (!file) console.log(JSON.stringify(rule, null, 2));
else {
  const set = (words) => `[${words.map((w) => JSON.stringify(w)).join(", ")}]`;
  writeFileSync(
    file,
    `// Made by scripts/link-rule.mjs: change workers/dashboard/src/shell/shell-paths.ts or handles.ts instead.
nonisolated enum LinkRule {
  static let linked: Set<String> = ${set(rule.linked)}
  static let pages: Set<String> = ${set(rule.pages)}
  static let reserved: Set<String> = ${set(rule.reserved)}
  static let handle = ${JSON.stringify(rule.handle).replace(/^"|"$/g, '#"').replace(/#"$/, '"#').replaceAll("\\\\", "\\")}
}
`,
  );
}
