// Whether the person's assistant may work in the file in front, with what its app offers (offers.ts). What they said is kept in their
// account, which decides (workers/cloud/agents/assistant-files.ts); here Alto asks them, in its own words and once for each message at most.
// In doubt it is a no.
import type { AssistantTool } from "../../../../../packages/sdk/src/experimental-assistant";
import type { AssistantAsk, AssistantGrants, AssistantMay } from "../../../../cloud/agents/assistant-files";
import { accountResource } from "../../account/account-resource";
import { getLiveFile } from "../../files/livefile/records";
import { liveFileTitle } from "../../files/livefile/names";
import { plainly } from "../../lib/plainly";
import { promptQueue } from "../../lib/prompt-queue";
import { authorLine } from "../../lib/publisher";
import { plainName, shownName } from "../../lib/shown-name";
import type { AppOffer, Turn } from "./offers";

const kept = accountResource<AssistantGrants>("assistant-files");
export const loadFileGrants = kept.load;
export const onFileGrantsChanged = kept.onChanged;
/** Takes a yes back: for a file by its id, or for an app by its DID. */
export const forgetFileGrant = (what: { file: string } | { app: string }): Promise<unknown> => kept.call("repeatable", "", { method: "DELETE", body: JSON.stringify(what) }).finally(() => kept.load(true));

export const CANT_CHECK = "Alto can't check right now whether the person allows this. They can try again in a moment.";
const SAID_NO = "The person said no. Don't try again before their next message.";
const ASKED = "The person was asked something already for this message. Say what else you would do, and go on once they write again.";
const OUTSIDE_NEXT = "The person let you work in this file. This step goes beyond it or can't be taken back, so they are asked about it on its own: say what you would do, and do it once they write again.";

/** The question on screen (file-question.tsx). `file`: none for the first app a conversation makes. `sends`: what the tool sends out of the file, whole; a yes to that is for this one call and kept nowhere. */
export interface FileQuestion extends AssistantAsk {
  id: number;
  file?: { name: string; app: string; icon?: string; appKey: string; publisher: string };
  sends?: { tool: string; what: string };
  answer: (how: "file" | "always" | undefined) => void;
}
const questions = promptQueue<FileQuestion>();
export const currentFileQuestion = questions.current;
export const onFileQuestions = questions.on;
export const answerFileQuestion = questions.answer;

/** Asks, until `signal` says that it is asked for no more, which is a no. */
async function ask(q: Omit<FileQuestion, "id" | "answer">, signal: AbortSignal): Promise<"file" | "always" | undefined> {
  if (signal.aborted) return undefined;
  const asked = questions.ask(q);
  const { id } = questions.queued().at(-1)!;
  const away = () => questions.answer(id, undefined);
  signal.addEventListener("abort", away);
  const [how] = await asked.finally(() => signal.removeEventListener("abort", away));
  return how;
}
const post = (body: Record<string, unknown>) => kept.call<AssistantMay>("repeatable", "", { method: "POST", body: JSON.stringify(body) });

/** Why the assistant may not run `tool` with `input` in the file of `offer`, in words for it; undefined where it may. */
export async function mayWorkIn({ app, file }: AppOffer, turn: Turn, tool: AssistantTool, input: unknown, signal: AbortSignal): Promise<string | undefined> {
  if (turn.no) return SAID_NO;
  // One that whoever has its link can open has no person's yes to go by.
  if (!file || file.live) return "Alto's assistant can't work in this file.";
  const now = (await getLiveFile(file.id)) ?? file;
  const name = plainName(liveFileTitle(now, app), 200);
  const appName = shownName(app.name, app.bundleId);
  const call = { do: "may", chat: turn.chat, app: app.bundleId, file: now.actor ?? `device:${file.id}`, name, appName, ...(turn.worked && { worked: true }) };
  const shown = { name, app: appName, icon: app.icon, appKey: app.key, publisher: authorLine(app) };
  try {
    const may = await post(call);
    if ("ok" in may && !tool.outside) return undefined;
    if (turn.asked) return ASKED;
    turn.asked = true;
    // Whether it may work here at all comes first, and alone: the press on what a tool sends out counts for nothing else.
    if ("ask" in may) {
      const how = await ask({ ...may.ask, file: shown }, signal);
      if (!how) return (turn.no = true), SAID_NO;
      const done = await post({ ...call, how: may.ask.yes ? how : "on" });
      if (may.ask.yes) void kept.load(true);
      if (!("ok" in done)) return CANT_CHECK;
      return tool.outside ? OUTSIDE_NEXT : undefined;
    }
    const how = await ask({ yes: false, always: false, from: [], viewer: false, shared: false, file: shown, sends: { tool: tool.name, what: plainly(JSON.stringify(input, null, 2) ?? "") } }, signal);
    if (!how) return (turn.no = true), SAID_NO;
    // They may have taken a while: it still has to stand.
    return "ok" in (await post(call)) ? undefined : CANT_CHECK;
  } catch {
    return CANT_CHECK;
  }
}

/** Why conversation `chat` may not make or change an app now; undefined where it may. */
export async function mayMake(chat: string, worked: boolean, signal: AbortSignal): Promise<string | undefined> {
  const call = { do: "draft", chat, ...(worked && { worked }) };
  const may = await post(call);
  if ("ok" in may) return undefined;
  if (!(await ask(may.ask, signal))) return SAID_NO;
  return "ok" in (await post({ ...call, said: true })) ? undefined : CANT_CHECK;
}
/** Conversation `to` is a copy of `from`. `worked`: of `from`. */
export const noteCopy = async (from: string, to: string, worked: boolean): Promise<undefined> => void (await post({ do: "copied", from, to, ...(worked && { worked }) }));
