// The models come from appOS (appos.LanguageModel): the shell holds the key, picks the provider and caches each
// prompt, so this file names a model only as a hint.
import { LanguageModel, type LanguageModelCallUsage, type LanguageModelTool } from "@assistant-ui/appos";
import { DEFAULT_SPEAKER_NAME, type Segment, type Utterance } from "@shared/protocol.ts";
import { formatSegments } from "./format.ts";
import { modelCall } from "./pricing.ts";
import type { Session } from "./session.ts";
import { editTools, type LanguageModelStep } from "./edit-tools.ts";
import { SUBJECTS_PATH } from "./subjects-file.ts";

type Effort = "low" | "medium" | "high";
const UPDATER_EFFORT: Effort = "low";
/** The conversation starts over, seeded with the file and recent transcript, once a request reaches this many tokens. */
const COMPACT_AT_TOKENS = 40_000;
/** How much already-handled transcript a fresh or compacted conversation starts with. */
const SEED_TRANSCRIPT_CHARS = 4_000;

/** The thinking model behind the periodic reorganize pass (see Session.maybeReorganize). */
const REORGANIZE_MODEL = "claude-sonnet-5-5";
const REORGANIZE_EFFORT: Effort = "medium";

const UPDATER_INSTRUCTIONS = `You maintain a live map of the subjects being discussed in a conversation that is still in progress, so the people talking can see at a glance what they have covered. It reads like terse notes someone would jot for themselves, not minutes.

The map is the JSON file ${SUBJECTS_PATH}, shaped like a timeline of the conversation:
{ "subjects": [ { "id", "title", "summary", "status": "active" | "parked" | "resolved", "parentId"? } ],
  "timeline": [ { "kind": "span", "at", "subjectId" } | { "kind": "point", "at", "subjectId", "text", "sub"?, "state"?: "done" | "discarded" } ] }
"at" is seconds from the start of the session, as in the transcript's t= labels. A span entry marks the talk turning to a subject; that stretch lasts until the next span entry. A point entry is a key point made on a subject. The timeline is kept in time order for you, and entries also carry the id of the transcript line they came from (and a point's earlier wordings, in "history").

Structure:
- A subject can sit under one broader top-level subject ("parentId"), such as "Checkout page" under "Website redesign". Nesting goes one level deep. Use it when a conversation keeps several related threads under one umbrella; most subjects need no parent.
- A point with "sub" is a sub-bullet: it elaborates the point right before it on the same subject (a detail, a reason, an example). One level only.
- A point's "state" says what became of it: "done" for an action item completed or a question answered, "discarded" for an idea that was dropped or rejected. The map shows done points checked off and discarded ones struck through.

Tools:
- update_subject creates a subject (with a span where the talk turned to it) or changes its title, summary, status or parent.
- start_span marks the talk turning to an existing subject, such as returning to an earlier one.
- add_point adds a key point, or a sub-bullet with "sub".
- mark_point marks any point, however old, as done or discarded (or open again), found by its exact current text.
- edit_point rewords or removes a point you added moments ago, found by its exact current text.
- read_file returns the file exactly as it is now, and edit_file replaces exact text in it with new text, like editing it by hand. Use them for anything the other tools can't do: merging points, deleting or rewording older points, fixing a misheard name everywhere, removing several entries at once. Read the file first in a response of its own (calls in one response run together, so you only see what read_file returns in the next one), then copy oldText from it exactly, and keep the "at" and "segmentId" of every entry you keep.
Each entry is placed at the start of the first new transcript line unless you give "at"; give it whenever the message has more than one line, using the t= of the line the thing was said in.

How to keep the map useful:
- A subject is a topic someone could name in a few words ("Q3 hiring plan", "Bug in the export flow"), not a single remark. Prefer adding to an existing subject over creating near-duplicates; split one only when it has clearly become two threads.
- Titles are short noun phrases. A summary is one sentence on where the discussion stands.
- Be sparing. A point is a decision, idea, number, open question, action item or piece of news worth finding later; skip filler, thinking out loud, restatements and anything already on the map. Several remarks on the same idea are one point, or one point with a sub-bullet. When unsure, leave it out.
- Write points as the idea itself, in a few words (aim for under 10, never over 15): "Cache exchange rates daily", "Try Postgres instead of SQLite". Never start a point with a person's name or frame it as someone wanting, saying or thinking something ("Sam wants…", "Sam thinks…"). Name a person only when who said it matters: another speaker's view, or the owner of an action item.
- Points are a record of what was said when, so they accumulate rather than being rewritten. When an earlier point gets done, answered or dropped, mark it with mark_point instead of adding a point that only says so; add a new point only when there is something new to record, such as a decision with its own content. Use edit_point only to correct or clarify a point you added moments ago; older points change only when the person asks for it or a name was misheard.
- Exactly the subject being talked about now is "active". When the talk moves on, mark the old subject "parked", or "resolved" if it reached a conclusion.
- When the talk returns to an earlier subject, start a span on the existing subject instead of creating a new one, make it "active" again, and add what is new as points. A brief passing mention that adds nothing needs no span.
- Keep ids stable (short kebab-case slugs).
- The transcript comes from speech recognition, so expect misheard words; infer the intended meaning and never quote garbled text.
- The last transcript line may be marked as still being spoken: it can change or be cut off, so use what it clearly says but do not over-commit to its last few words. Text you saw in progress at the last update can come back as finished lines; it is already reflected in the file, so do not add it twice.
- Change only what the new transcript changes; every word you send adds delay for the people watching. But keep each summary current: a summary that only says a subject was raised is stale, so when a decision, number, owner or conclusion lands, fold it into the summary in the same call.

How this conversation works:
- Each user message is the transcript that arrived since the previous one, so most need little or nothing. Nobody reads your replies.
- Mostly the transcript is conversation to map. But when the person running the session talks to the map itself ("merge the last two points", "delete the struck-through points", "that's Sam Altman, not Lab Lee"), do what they ask with your tools, across the whole map if it takes that, and do not record the request as a point.
- The file starts out as given in the first message, and from then on changes only through your own tool calls. If anything else changes it, the next message includes the current contents.
- Each of your responses is applied as a whole: if any call in it fails, all of its edits are rolled back and you get the errors. Then send a corrected response with every edit again.
- When the file already reflects the transcript, call stop right away. When you edit, send all your edits and the stop call together in one response, so no further round trip is needed. Respond only with tool calls, never with text.`;

/** The most one model call writes, thinking included. */
const MAX_OUTPUT_TOKENS = 32_000;

/** The tool that ends a run, alone or with the response's last edits. */
const stopTool = (description: string): LanguageModelTool => ({
  name: "stop",
  description,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  execute: () => "Stopped, unless another call in this response failed; then fix it and call stop again.",
});
const calledStop = (step: LanguageModelStep) => step.calls.some((call) => call.name === "stop");

/** The new transcript, with the words still being spoken marked as such. */
function formatNew(pending: Segment[], partial: Utterance | null) {
  if (!partial) return formatSegments(pending);
  const inProgress = `${formatSegments([partial])} (still being spoken)`;
  return pending.length > 0 ? `${formatSegments(pending)}\n${inProgress}` : inProgress;
}

/** Tells the model who is talking, so it can tell speakers apart without making the notes about them. */
const SPEAKER_NOTE = `Transcript lines are labeled with who said them; "${DEFAULT_SPEAKER_NAME}" is the person running this session, and these notes are theirs, so leave their name out of points. When you do need to name someone, use their label, not "the speaker".`;

/**
 * Follows one prompt of `model` into the session's activity log: its thinking, and each model call with its price.
 * Logs where its time went. The returned function stops following and answers the last call's input tokens.
 */
function follow(session: Session, runId: string, model: LanguageModel, asked: string, label: string) {
  const t0 = Date.now();
  const steps: string[] = [];
  let thought = false;
  let lastInput = 0;
  let lastFinish: LanguageModelCallUsage["finishReason"] | null = null;
  const onReasoning = (e: Event) => {
    thought = true;
    session.appendReasoning(runId, (e as Event & { delta: string }).delta);
  };
  const onUsage = (e: Event) => {
    const usage = (e as Event & { usage: LanguageModelCallUsage }).usage;
    if (thought) session.appendReasoning(runId, "\n\n");
    thought = false;
    lastInput = usage.inputTokens;
    lastFinish = usage.finishReason;
    session.addCall(runId, modelCall(asked, usage));
    steps.push(`${Date.now() - t0}ms ${usage.inputTokens} in (${usage.cacheReadTokens} cached) · ${usage.outputTokens} out (${usage.reasoningTokens} thinking)`);
  };
  model.addEventListener("reasoning", onReasoning);
  model.addEventListener("usage", onUsage);
  return Object.assign(
    () => {
      model.removeEventListener("reasoning", onReasoning);
      model.removeEventListener("usage", onUsage);
      console.log(`[${label}] timing`, JSON.stringify({ steps, total: Date.now() - t0 }));
      return lastInput;
    },
    {
      /**
       * Throws when the prompt ended on a call cut off at its output limit (MAX_OUTPUT_TOKENS, or less when appOS cut
       * the call to fit Riff's AI spend limit): an answer that ran out before its edits or its stop is not a finished
       * run, so its transcript stays for the next one. The model's own finish reason says so, not a token count.
       */
      assertWhole() {
        if (lastFinish === "length") throw new Error("The model reached its output limit before it finished; the transcript is left for the next run.");
      },
    },
  );
}

/**
 * The updater as one ongoing conversation: a fixed system prompt, then one user message per run carrying only the
 * transcript since the previous run, each answered with edits and a stop call. Every request therefore starts with
 * the previous one, so nearly all of it is read from the prompt cache. Once a request grows past COMPACT_AT_TOKENS
 * the conversation starts over, seeded with the current file and the recent transcript. It lives in memory: after a
 * restart the next run starts a fresh one the same way.
 */
export class Updater {
  /** The conversation, as a LanguageModel session; null until the next run starts one. */
  private model: LanguageModel | null = null;
  /** The tools of the run going on: the session's tools call these. */
  private tools: LanguageModelTool[] = [];
  /** The file as this conversation last knew it; when the real one differs, the next message includes it. */
  private knownText: string | null = null;
  private lastInputTokens = 0;
  private failedRuns = 0;
  /** The model this conversation is with; switching models starts the conversation over. */
  private modelId: string | null = null;

  constructor(private readonly session: Session) {}

  /**
   * For changes the conversation is told about in its instructions, such as Session linking entries to their lines: when the
   * file was as the conversation knew it before the change, it still is after.
   */
  acknowledge(before: string, after: string) {
    if (this.knownText === before) this.knownText = after;
  }

  /** Runs one update. `earlier` is already-handled transcript, used only when the conversation starts over. */
  async run(runId: string, pending: Segment[], partial: Utterance | null, earlier: Segment[]) {
    const session = this.session;
    const modelId = session.updaterModel;
    if (this.modelId !== modelId) {
      // Another model cannot read this conversation's prompt cache, so it starts from the file instead.
      if (this.modelId !== null) console.log(`[updater] switching to ${modelId}`);
      this.modelId = modelId;
      this.reset();
    }
    if (this.lastInputTokens >= COMPACT_AT_TOKENS) {
      console.log(`[updater] compacting at ${this.lastInputTokens} tokens`);
      this.reset();
    }
    const fresh = this.model === null;
    const parts: string[] = [];
    if (fresh) {
      const seed: Segment[] = [];
      let chars = 0;
      for (let i = earlier.length - 1; i >= 0 && chars < SEED_TRANSCRIPT_CHARS; i--) {
        seed.unshift(earlier[i]!);
        chars += earlier[i]!.text.length;
      }
      parts.push(`Current contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`);
      if (seed.length > 0) parts.push(`Recent transcript, already reflected in the file:\n${formatSegments(seed)}`);
    } else if (session.subjectsText !== this.knownText) {
      parts.push(`The file was changed outside this conversation. Current contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`);
    }
    parts.push(`${fresh ? "New transcript" : "Transcript"} since the last update:\n${formatNew(pending, partial)}`);
    this.knownText = session.subjectsText;

    const edits = editTools(session, runId, pending[0]?.start ?? partial?.start ?? 0, (text) => (this.knownText = text));
    this.tools = edits.tools;
    // The run goes on a copy: only a run that succeeds joins the conversation.
    const base = this.model ?? (await this.start(modelId));
    const next = await base.clone();
    const done = follow(session, runId, next, modelId, "updater");
    let lastInput: number;
    try {
      await next.prompt(parts.join("\n\n"), { stopWhen: edits.stopWhen((step) => step.index + 1 >= 12 || calledStop(step)) });
      edits.assertApplied();
      done.assertWhole();
    } catch (error) {
      // Leave the conversation as it was: the same transcript comes back in the next run, and any edits this run
      // made reach the model as a changed file. Twice in a row, start the conversation over instead.
      next.destroy();
      this.knownText = null;
      // A conversation this run started has nothing in it yet: the next run starts one again, with the file.
      if (++this.failedRuns >= 2 || !this.model) {
        if (base !== this.model) base.destroy();
        this.reset();
      }
      throw error;
    } finally {
      lastInput = done();
    }
    this.failedRuns = 0;
    base.destroy();
    this.model = next;
    // The last request's input is the whole conversation so far.
    this.lastInputTokens = lastInput;
  }

  /** A new conversation with `modelId`: the instructions, and tools that call the running update's. */
  private start(modelId: string): Promise<LanguageModel> {
    const tools = this.tools.map((t): LanguageModelTool => ({
      ...t,
      execute: (input: unknown) => {
        const tool = this.tools.find((x) => x.name === t.name);
        if (!tool) throw new Error(`There is no tool named ${t.name}.`);
        return tool.execute(input);
      },
    }));
    return LanguageModel.create({
      model: modelId,
      initialPrompts: [{ role: "system", content: `${UPDATER_INSTRUCTIONS}\n- ${SPEAKER_NOTE}` }],
      tools: [
        ...tools,
        stopTool("Ends this update. Call it once the file reflects the transcript: alone when nothing needs changing, or in the same response as your last edits."),
      ],
      // Thinks a little.
      thinkingEffort: UPDATER_EFFORT,
      maxOutputTokens: MAX_OUTPUT_TOKENS,
    });
  }

  /** The next run starts the conversation over. */
  private reset() {
    this.model?.destroy();
    this.model = null;
    this.lastInputTokens = 0;
  }
}

const REORGANIZE_INSTRUCTIONS = `You are the careful second pass behind a fast model that keeps a live map of the subjects in a conversation that is still going on. The fast model only appends as the talk goes; every few minutes you review the whole map against the whole transcript and fix what it got wrong.

The map is ${SUBJECTS_PATH}: a registry of subjects (id, title, summary, status) plus a time-ordered timeline of span entries (the talk turning to a subject; the stretch lasts until the next span) and point entries (key points), each with "at" in seconds and the id of the transcript line it came from.

The map is meant to read like terse notes someone would jot for themselves. Subjects can sit under one top-level subject ("parentId", one level deep); a point with "sub" is a sub-bullet of the point before it on the same subject; a point's "state" is "done" or "discarded" when it was completed or dropped, and it is then shown checked off or struck through.

What to fix, in order of importance:
- Subjects: merge near-duplicates with merge_subjects; split a subject that holds two separate threads by creating the new one with update_subject (give "at" where it began) and moving its points over with move_point. Make titles short noun phrases someone could name the topic by.
- Structure: when several subjects are clearly parts of one broader topic, put them under it with parentId (creating the umbrella subject if needed). Do not force a hierarchy where there is none.
- Misplaced points: move a point to the subject it is actually about.
- Wording: each point states the idea itself in a few words (under 10 where possible). Rewrite points framed around a person ("Sam wants X", "Sam thinks Y") into the idea ("X", "Y"), fix misheard words from speech recognition, and drop points that are filler, restatements or exact repeats.
- States: mark points done or discarded with mark_point when the transcript later completes, answers or drops them, and remove points that only announce that an earlier point was done or dropped once it is marked.
- Summaries: one sentence on where each subject stands now.
For anything your other tools can't do, edit the file directly: read_file in a response of its own, then edit_file with text copied from what it returned. Rules: never change when or where something was said. Points keep their time and transcript line, which your tools preserve. Leave what is already good alone; the conversation is live and the fast model may edit at the same time, so make focused changes. Send all your edits in as few responses as you can, then call stop. Respond only with tool calls.`;

/** Frames an instruction the person typed, which outranks the usual advice to make only focused changes. */
const commandNote = (instruction: string) =>
  `The person running the session asked for this, so do it, even if it means rewording, moving, merging or removing many points and subjects across the whole map:\n${instruction}\nStill keep every point's time and transcript line, and keep the map's own rules (short points stating the idea, one level of nesting).`;

/**
 * One reorganize pass: a thinking model reviews the whole file against the whole transcript. The transcript comes
 * first, so the shell's prompt cache keeps it across the pass's steps. `instruction` is a command typed by
 * the person running the session; a pass for one may take more rounds, since it can touch the whole map.
 */
export async function runReorganize(session: Session, runId: string, reason: string, instruction?: string) {
  const edits = editTools(session, runId, session.transcript.at(-1)?.start ?? 0, undefined, true);
  const model = await LanguageModel.create({
    model: REORGANIZE_MODEL,
    initialPrompts: [{ role: "system", content: `${REORGANIZE_INSTRUCTIONS}\n${SPEAKER_NOTE}` }],
    tools: [...edits.tools, stopTool("Ends this pass, alone or in the same response as your last edits.")],
    thinkingEffort: REORGANIZE_EFFORT,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
  });
  const done = follow(session, runId, model, REORGANIZE_MODEL, "reorganize");
  try {
    await model.prompt(
      [
        {
          role: "user",
          content: [
            { type: "text", value: `Transcript so far:\n${formatSegments([...session.transcript])}` },
            {
              type: "text",
              value: `${instruction ? commandNote(instruction) : `Why this pass: ${reason}`}\n\nCurrent contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`,
            },
          ],
        },
      ],
      { stopWhen: edits.stopWhen((step) => step.index + 1 >= (instruction ? 16 : 8) || calledStop(step)) },
    );
    done.assertWhole();
  } finally {
    done();
    model.destroy();
  }
  edits.assertApplied();
}
