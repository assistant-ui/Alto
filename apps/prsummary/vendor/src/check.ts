/**
 * The checks write_summary runs on a page before accepting it. Shared by the in-Worker agent (agent.ts), the Actions
 * runner (runner/agent.ts) and the Worker's result endpoint, so imports stay pure.
 */
import { marked } from "marked";
import { checkReviewBlock, isReviewBlockLang } from "./review-blocks.js";

const MAX_PROSE_WORDS = 380;

/** Checks the page before accepting it: review blocks must parse, and lockfiles must not appear. */
export function checkSummary(md: string): string | undefined {
  // The blocks as the page draws them (web/src/markdown.tsx): marked's code tokens, whatever the fence or line endings.
  for (const t of marked.lexer(md, { gfm: true })) {
    if (t.type !== "code") continue;
    const lang = t.lang ?? "";
    if (!isReviewBlockLang(lang)) continue;
    const r = checkReviewBlock(lang, t.text);
    if (!r.ok) return `Your \`\`\`${lang} block is invalid: ${r.error}`;
  }
  const prose = md.replace(/```[\s\S]*?```/g, "");
  const title = prose.match(/^# (.+)$/m)?.[1];
  if (!title || !/^[^:]{2,40}: \S/.test(title)) return "The title must be a # heading: the part of the product it touches, a colon, then the outcome. Example: # LangGraph: interrupts now stop the server run";
  const lead = prose.split(/^# .+$/m)[1]?.split(/^## /m)[0]?.trim() ?? "";
  if (lead) return "Don't add text between the title and \"## What\": the title is the bottom line.";
  if (/^\s*(?:[-*] )?\*{0,2}(before|after|now|context|decision|consequences?):/im.test(prose)) return "Drop labels like \"Before:\" or \"After:\". Write plain sentences: \"Before, …\" then \"Now …\".";
  if (/^[ \t]+[-*] /m.test(prose)) return "Nested bullets: flatten them, one line per bullet.";
  const how = prose.split(/^## How\s*$/m)[1]?.split(/^#/m)[0] ?? "";
  const howItems = how.split("\n").filter((l) => /^[-*] /.test(l));
  if (howItems.length > 4) return `"## How" has ${howItems.length} bullets. Keep at most 4: the architecture only, which parts talk to which and where the new logic lives. Drop failure handling and edge cases.`;
  const long = howItems.find((l) => l.split(/\s+/).length > 18);
  if (long) return `A "## How" bullet is too long: "${long.slice(0, 60)}…". One short line each.`;
  const extra = [...prose.matchAll(/^##+ (.+)$/gm)].map((m) => m[1]!.trim()).filter((h) => !/^(what|how|changes)$/i.test(h));
  if (extra.length) return `Extra section "${extra[0]}": only the title, bottom line, before/after, blocks "## What", "## How" and "## Changes" are allowed.`;
  const words = prose.split(/\s+/).filter(Boolean).length;
  if (words > MAX_PROSE_WORDS) return `${words} words besides the blocks; the page holds about 300. Cut to what a reviewer needs.`;
  if (/lock ?file|pnpm-lock|uv\.lock|package-lock|yarn\.lock|cargo\.lock|snapshot/i.test(md)) return "The page mentions lockfiles, snapshots or generated files. Remove those mentions.";
  return undefined;
}
