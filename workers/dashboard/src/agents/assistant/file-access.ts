// Whether the person's assistant may work in the file in front, with what its app offers (offers.ts). What they said is kept in their
// account, which decides (workers/cloud/agents/assistant-files.ts); here Alto asks them, in its own words: whether it may work in the file, what a tool may send out of it, and whether an app may be made from what was read, each once for a message at most (offers.ts Said). A yes lets what they asked for go on at once, to the next of these where it needs that too.
// Before a call takes away what people wrote it asks as well, each time, or once for all of the message. That is kept nowhere.
// In doubt it is a no.
import { SAID_NO, type AssistantTool, type Loss } from "../../../../../packages/sdk/src/experimental-assistant";
import type { AssistantAsk, AssistantGrants, AssistantMay } from "../../../../cloud/agents/assistant-files";
import { accountResource } from "../../account/account-resource";
import { RefusalError } from "../../platform/cloud/refusal";
import { getLiveFile } from "../../files/livefile/records";
import { liveFileTitle } from "../../files/livefile/names";
import { plainly } from "../../lib/plainly";
import { promptQueue } from "../../runtime/permissions/prompt-queue";
import { authorLine } from "../../apps/catalog/publisher";
import { plainName, shownName } from "../../../../../packages/protocol/src/shown-name";
import type { AppOffer, Said, Turn } from "./offers";

const kept = accountResource<AssistantGrants>("assistant-files");
export const loadFileGrants = kept.load;
export const onFileGrantsChanged = kept.onChanged;
/** Takes a yes back: for a file by its id, or for an app by its DID. */
export const forgetFileGrant = (what: { file: string } | { app: string }): Promise<unknown> => kept.change("", { method: "DELETE", body: JSON.stringify(what) }, (now) => !("file" in what ? now.files[what.file] : now.apps[what.app]));

export const CANT_CHECK = "Alto can't check right now whether the person allows this. They can try again in a moment.";
/** Why a step that the account didn't answer with a yes or a question may not go: the cloud's own words where the assistant is stopped for everybody. */
export const whyNot = (e: unknown): string => (e instanceof RefusalError && e.code === "stopped" ? e.message : CANT_CHECK);
const ASKED = "The person was asked about such a step already for this message. Say what else you would do, and go on once they write again.";

/** What the person pressed: this file, always in its app, or this file and the way back to those read before. */
export type Answer = "file" | "always" | "both";
/** What a call would take away, as it is shown. `more`: not all of it fits. */
export type ShownLoss = Loss & { more?: true };
/** The question on screen (file-question.tsx). `file`: none for the first app a conversation makes. `sends`: what the tool sends out of the file, whole; a yes to that is for this one call and kept nowhere. */
export interface FileQuestion extends AssistantAsk {
  id: number;
  /** It says that what the assistant writes in this app may be code. */
  code?: true;
  file?: { name: string; app: string; icon?: string; appKey: string; publisher: string };
  sends?: { tool: string; what: string };
  /** What a call would take away in the file, in the app's words. "always" is for the rest of the message. */
  loss?: ShownLoss;
  answer: (how: Answer | undefined) => void;
}
const questions = promptQueue<FileQuestion>();
export const currentFileQuestion = questions.current;
export const onFileQuestions = questions.on;
export const answerFileQuestion = questions.answer;

/** The person said no, which holds for the rest of the message; a question taken away as they stopped the answer is no answer of theirs. */
const refused = (said: Said, signal: AbortSignal): string => {
  if (!signal.aborted) said.no = true;
  return SAID_NO;
};
/** Asks, until `signal` says that it is asked for no more, which is a no. */
async function ask(q: Omit<FileQuestion, "id" | "answer">, signal: AbortSignal): Promise<Answer | undefined> {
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
export async function mayWorkIn({ app, file, tools }: AppOffer, turn: Turn, tool: AssistantTool, input: unknown, signal: AbortSignal): Promise<string | undefined> {
  const { said } = turn;
  if (said.no) return SAID_NO;
  // One that whoever has its link can open has no person's yes to go by.
  if (!file || file.live) return "Alto's assistant can't work in this file.";
  const now = (await getLiveFile(file.id)) ?? file;
  const name = plainName(liveFileTitle(now, app), 200);
  const appName = shownName(app.name, app.bundleId);
  const call = { do: "may", chat: turn.chat, app: app.bundleId, file: now.actor ?? `device:${file.id}`, name, appName, ...(turn.worked && { worked: true }), ...(!tool.writes && { code: true }) };
  const shown = { name, app: appName, icon: app.icon, appKey: app.key, publisher: authorLine(app) };
  try {
    const may = await post(call);
    // Whether it may work here at all comes first, and alone: the press on what a tool sends out counts for nothing else.
    if ("ask" in may) {
      if (said.works) return ASKED;
      said.works = true;
      // Each question in an app with a tool that writes code says so, whichever tool it is for, as the yes is then for those too. The one place
      // that decides it: the account hears `coded` of a question that said it, and of no other. A viewer's assistant only reads.
      const code = !may.ask.viewer && tools.some((t) => !t.writes);
      const how = await ask({ ...may.ask, ...(code && { code }), file: shown }, signal);
      if (!how) return refused(said, signal);
      const done = await post({ ...call, how: may.ask.yes ? (how === "always" ? "always" : "file") : "on", named: may.ask.named, ...(how === "both" && may.ask.both && { both: true }), ...(code && { coded: true }) });
      if (may.ask.yes) void kept.load(true);
      // Something was read meanwhile that the question didn't name: that is asked at their next message.
      if (!("ok" in done)) return ASKED;
    }
    if (!tool.outside) return undefined;
    if (said.sends) return ASKED;
    said.sends = true;
    const how = await ask({ yes: false, always: false, from: [], named: [], viewer: false, shared: false, file: shown, sends: { tool: tool.name, what: plainly(JSON.stringify(input, null, 2) ?? "") } }, signal);
    if (!how) return refused(said, signal);
    // They may have taken a while: it still has to stand.
    return "ok" in (await post(call)) ? undefined : CANT_CHECK;
  } catch (e) {
    return whyNot(e);
  }
}

/** Why the assistant may not take away what `loss` says in the file of `offer`; undefined where it may. */
export async function mayLose({ id, app, file }: AppOffer, { said }: Turn, loss: ShownLoss, signal: AbortSignal): Promise<string | undefined> {
  if (said.no) return SAID_NO;
  if (said.loses === id) return undefined;
  const name = plainName(liveFileTitle((await getLiveFile(file!.id)) ?? file!, app), 200);
  const how = await ask({ yes: false, always: false, from: [], named: [], viewer: false, shared: false, file: { name, app: shownName(app.name, app.bundleId), icon: app.icon, appKey: app.key, publisher: authorLine(app) }, loss }, signal);
  if (!how) return refused(said, signal);
  if (how === "always") said.loses = id;
  return undefined;
}

/** Why conversation `chat` may not make or change an app now; undefined where it may. */
export async function mayMake(chat: string, worked: boolean, said: Said, signal: AbortSignal): Promise<string | undefined> {
  if (said.no) return SAID_NO;
  const call = { do: "draft", chat, ...(worked && { worked }) };
  const may = await post(call);
  if ("ok" in may) return undefined;
  if (said.makes) return ASKED;
  said.makes = true;
  if (!(await ask(may.ask, signal))) return refused(said, signal);
  // Something read meanwhile that the question didn't name is asked at their next message.
  return "ok" in (await post({ ...call, said: true, named: may.ask.named })) ? undefined : ASKED;
}
/** Conversation `chat` is deleted: what the account keeps of it goes. */
export const noteDeleted = async (chat: string): Promise<void> => void (await post({ do: "deleted", chat }));
/** Conversation `to` is a copy of `from`. `worked`, `toWorked`: of each. */
export const noteCopy = async (from: string, to: string, worked: boolean, toWorked: boolean): Promise<undefined> => void (await post({ do: "copied", from, to, ...(worked && { worked }), ...(toWorked && { toWorked }) }));
