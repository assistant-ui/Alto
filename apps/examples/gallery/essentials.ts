// The lines each example is about, highlighted in its Code tabs. An example an agent made from a base (base.json)
// highlights exactly what it changed: changedLines. The others name theirs here: files are paths in
// the example's folder; lines are named by their text, not their number, so an edit can't move a highlight onto
// another line.
//
//   "*"            the whole file
//   "text"         the one line that contains text
//   ["from", "to"] the line containing from, through the first line at or after it containing to

import { diffLines } from "diff";

export type Essential = "*" | string | readonly [from: string, to: string];

export const ESSENTIALS: Record<string, Record<string, readonly Essential[]>> = {
  "03-look-and-feel/01-color-scheme": {
    "host/src/host.tsx": ["useState<ColorSchemePreference>", "colorScheme={scheme}"],
    "app/use-match-media.ts": ["*"],
    "app/main.tsx": ['useMatchMedia("(prefers-color-scheme: dark)")'],
    "app/index.html": ["dark:scheme-dark", "dark:bg-neutral-950"],
  },
  "04-ai/01-ai": {
    "host/src/host.tsx": ["services={{ ai: echoModel }}"],
    "app/main.tsx": ["alto.LanguageModel.create()", "session.promptStreaming(", "e instanceof CloudError"],
  },
  "04-ai/02-ai-gateway": {
    "host/src/host.tsx": ['aiGateway({ url: "/api/ai" })', "services={{ ai }}"],
    "host/api/ai.ts": ["export async function POST", 'aiErrorResponse(503, "unavailable"', "return aiResponse("],
    "app/main.tsx": ["alto.LanguageModel.create(", "session.promptStreaming("],
  },
  "05-permissions-and-spend/01-permissions": {
    "host/src/host.tsx": [
      ["const onPermissionRequest = (request: PermissionRequest) =>", "    );"],
      'permissions={{ ai: "prompt" }}',
      "onPermissionRequest={onPermissionRequest}",
    ],
  },
  "05-permissions-and-spend/02-permission-dialog": {
    "host/src/host.tsx": ['permissions={{ ai: "prompt" }}'],
  },
  "06-assistant/01-assistant": {
    "app/public/manifest.webmanifest": ['"roles": ["assistant"]', '"home": true', '"actors"'],
    "app/backend/index.ts": ["export class Home {}"],
    "app/main.tsx": ["alto.onAssistantContext(setFront)", "alto.onSelection(setSelection)", "session.promptStreaming("],
  },
  "05-permissions-and-spend/03-spend-limit": {
    "host/src/host.tsx": [["const tabStore: SpendStore = {", "};"], "spendLimit={limit}", "spendStore={tabStore}"],
  },
  "04-ai/03-ai-errors": {
    "host/src/host.tsx": [["const ai: AiService = (request) => {", "return echoModel(request);"], "services={{ ai }}"],
  },
  "02-embedding/04-screens": {
    "host/src/host.tsx": ["const request = reply({ threadId })", "request.result.then", "allowSave ? page : readOnly", "<ReplyEditor "],
    "host/src/mail.ts": ["writeBody: tool(", "finishReply: tool(", 'replyPages("/reply.html"', 'screen("/drafts.html"'],
    "host/src/screen.ts": ["return { path, data,", "canSave: true", "canSave: false"],
    "app/screens.ts": [["export const screens =", "];"]],
    "app/open.tsx": [
      ["export function openDrafts()", "summaries.safeParse("],
      ["export function openReply()", "reply.safeParse("],
      'site.call("writeBody"',
      'await site.call("finishReply"',
      "const cancel =",
      "draft.data.canSave",
    ],
    "app/mail.tsx": ["<EmailList input=", "<Compose"],
  },
  "02-embedding/03-error-reports": {
    "host/src/host.tsx": ["forwardErrors={REPORTS}", "onLog={"],
    "host/api/reports.ts": ["const reports = readErrorReports(body);", "if (!reports)"],
    "app/main.tsx": ['alto.reportError("notes-didnt-load", error);'],
  },
  "02-embedding/01-without-react": {
    "host/src/host.ts": [["data: candidates[0]", "},"], "const embed = embedApp(", "embed.update(options);", "update({ data })", "embed.destroy();"],
    "app/main.ts": ["alto.onData<Candidate>", 'const dark = matchMedia("(prefers-color-scheme: dark)");', 'dark.addEventListener("change", show);'],
  },
  "02-embedding/02-inspect": {
    "host/src/host.tsx": ["loadBundle(SRC, abort.signal)", "if (running) return <AltoApp src={SRC}"],
  },
  "03-look-and-feel/02-frame": {
    "host/src/host.tsx": [["function AppFrame(", "style={{ flex: 1, ...style }}"]],
  },
};

/** The 1-based numbers of the lines of `text` that aren't in `base`: those an agent added or changed. */
export function changedLines(base: string, text: string): number[] {
  const out: number[] = [];
  let line = 1;
  for (const part of diffLines(base, text)) {
    if (part.removed) continue;
    if (part.added) for (let i = 0; i < part.count; i++) out.push(line + i);
    line += part.count;
  }
  return out;
}

/** The 1-based numbers of the lines `essentials` names in `text`; throws when one names no line, or two. */
export function essentialLines(text: string, essentials: readonly Essential[]): number[] {
  const lines = text.replace(/\n$/, "").split("\n");
  const only = (needle: string) => {
    const at = lines.flatMap((l, i) => (l.includes(needle) ? [i] : []));
    if (at.length !== 1) throw new Error(`${JSON.stringify(needle)} is on ${at.length} lines, not one`);
    return at[0];
  };
  const out = new Set<number>();
  for (const e of essentials) {
    if (e === "*") lines.forEach((_, i) => out.add(i + 1));
    else if (typeof e === "string") out.add(only(e) + 1);
    else {
      const from = only(e[0]);
      const to = lines.findIndex((l, i) => i >= from && l.includes(e[1]));
      if (to < 0) throw new Error(`no ${JSON.stringify(e[1])} at or after ${JSON.stringify(e[0])}`);
      for (let i = from; i <= to; i++) out.add(i + 1);
    }
  }
  return [...out].sort((a, b) => a - b);
}
