// Ported from Riff's server (server/agent.ts). The models come from appOS (apposModel, appos-client/ai-sdk): the shell holds the key and
// picks the provider, so this file names a model only as a hint.
import { apposModel } from "@assistant-ui/appos/ai-sdk";
import { type ModelMessage, streamText, tool } from "ai";
import { z } from "zod";
import type { Segment } from "@shared/protocol.ts";
import { formatSegments } from "./format.ts";
import { modelCall } from "./pricing.ts";
import type { Session } from "./session.ts";
import { editTools } from "./edit-tools.ts";
import { SUBJECTS_PATH } from "./subjects-file.ts";

/** "omitted" (thinks, shows nothing), "summarized" (shown in the transcript's run details, a little slower), or "off" (fastest). */
const UPDATER_THINKING: string = "omitted";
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

const thinkingOff = UPDATER_THINKING === "off";

const updaterOptions = (modelId: string) =>
  ({
    thinking: thinkingOff
      ? ({ type: "disabled" } as const)
      : ({ type: "adaptive", display: UPDATER_THINKING === "omitted" ? "omitted" : "summarized" } as const),
    effort: UPDATER_EFFORT,
    // Haiku has no server-side refusal fallback; the larger models do.
    ...(modelId.includes("haiku") ? {} : { fallbacks: "default" as const }),
  });

/** Prompt-cache breakpoint: the request up to here is reused by the next one. */
const cached = { anthropic: { cacheControl: { type: "ephemeral" } } } as const;

/** The new transcript, with the words still being spoken marked as such. */
function formatNew(pending: Segment[], partial: Segment | null, speakerName: string) {
  if (!partial) return formatSegments(pending, speakerName);
  const inProgress = `${formatSegments([partial], speakerName)} (still being spoken)`;
  return pending.length > 0 ? `${formatSegments(pending, speakerName)}\n${inProgress}` : inProgress;
}

/** Tells the model who is talking, so it can tell speakers apart without making the notes about them. */
const speakerNote = (name: string) =>
  `Transcript lines are labeled with who said them; "${name}" is the person running this session, and these notes are theirs, so leave their name out of points. When you do need to name someone, use their label, not "the speaker".`;

/** Streams one model run into the session's activity log, and logs where its time went. */
async function drain(session: Session, runId: string, result: ReturnType<typeof streamText<any, any>>, label: string) {
  const t0 = Date.now();
  const timing: Record<string, number | string> = {};
  const mark = (name: string) => (timing[name] ??= Date.now() - t0);
  let step = 0;
  for await (const part of result.stream) {
    if (part.type !== "start" && part.type !== "start-step") mark(`firstPart${step}`);
    if (part.type === "reasoning-start") mark(`thinkStart${step}`);
    else if (part.type === "reasoning-end") mark(`thinkEnd${step}`);
    else if (part.type === "tool-input-start") mark(`toolStart${step}`);
    else if (part.type === "text-start") mark(`textStart${step}`);
    else if (part.type === "tool-call") timing.calls = `${timing.calls ?? ""}${part.toolName}:${JSON.stringify(part.input).length} `;
    else if (part.type === "text-delta") timing.textChars = Number(timing.textChars ?? 0) + part.text.length;
    else if (part.type === "finish-step") {
      timing[`stepEnd${step}`] = Date.now() - t0;
      timing[`tokens${step}`] = `${part.usage.inputTokens ?? 0} in (${part.usage.inputTokenDetails?.cacheReadTokens ?? 0} cached) · ${part.usage.outputTokens ?? 0} out (${part.usage.outputTokenDetails?.reasoningTokens ?? "?"} thinking)`;
      step++;
    }
    if (part.type === "reasoning-delta" && part.text) {
      session.appendReasoning(runId, part.text);
    } else if (part.type === "reasoning-end") {
      session.appendReasoning(runId, "\n\n");
    } else if (part.type === "finish-step") {
      session.addCall(runId, modelCall(part.response.modelId, part.usage));
    } else if (part.type === "error") {
      throw part.error;
    }
  }
  timing.total = Date.now() - t0;
  console.log(`[${label}] timing`, JSON.stringify(timing));
  return timing;
}

/**
 * The updater as one ongoing conversation: a fixed system prompt, then one user message per run carrying only the
 * transcript since the previous run, each answered with edits and a stop call. Every request therefore starts with
 * the previous one, so nearly all of it is read from the prompt cache. Once a request grows past COMPACT_AT_TOKENS
 * the conversation starts over, seeded with the current file and the recent transcript. It lives in memory: after a
 * restart the next run starts a fresh one the same way.
 */
export class Updater {
  private messages: ModelMessage[] = [];
  /** The file as this conversation last knew it; when the real one differs, the next message includes it. */
  private knownText: string | null = null;
  private lastInputTokens = 0;
  private failedRuns = 0;
  /** The model this conversation is with; switching models starts the conversation over. */
  private modelId: string | null = null;

  constructor(private readonly session: Session) {}

  /**
   * For changes the conversation is told about in its instructions, such as the server extending span ends: when the
   * file was as the conversation knew it before the change, it still is after.
   */
  acknowledge(before: string, after: string) {
    if (this.knownText === before) this.knownText = after;
  }

  /** Runs one update. `earlier` is already-handled transcript, used only when the conversation starts over. */
  async run(runId: string, pending: Segment[], partial: Segment | null, earlier: Segment[]) {
    const session = this.session;
    const speaker = session.speakerName;
    const modelId = session.updaterModel;
    if (this.modelId !== modelId) {
      // Another model cannot read this conversation's prompt cache, so it starts from the file instead.
      if (this.modelId !== null) console.log(`[updater] switching to ${modelId}`);
      this.modelId = modelId;
      this.messages = [];
      this.lastInputTokens = 0;
    }
    if (this.lastInputTokens >= COMPACT_AT_TOKENS) {
      console.log(`[updater] compacting at ${this.lastInputTokens} tokens`);
      this.messages = [];
      this.lastInputTokens = 0;
    }
    const fresh = this.messages.length === 0;
    const parts: string[] = [];
    if (fresh) {
      const seed: Segment[] = [];
      let chars = 0;
      for (let i = earlier.length - 1; i >= 0 && chars < SEED_TRANSCRIPT_CHARS; i--) {
        seed.unshift(earlier[i]!);
        chars += earlier[i]!.text.length;
      }
      parts.push(`Current contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`);
      if (seed.length > 0) parts.push(`Recent transcript, already reflected in the file:\n${formatSegments(seed, speaker)}`);
    } else if (session.subjectsText !== this.knownText) {
      parts.push(`The file was changed outside this conversation. Current contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`);
    }
    parts.push(`${fresh ? "New transcript" : "Transcript"} since the last update:\n${formatNew(pending, partial, speaker)}`);
    const user: ModelMessage = { role: "user", content: parts.join("\n\n") };
    this.knownText = session.subjectsText;

    const edits = editTools(session, runId, pending[0]?.start ?? partial?.start ?? 0, (text) => (this.knownText = text));
    const result = streamText({
      model: apposModel(modelId),
      instructions: { role: "system", content: `${UPDATER_INSTRUCTIONS}\n- ${speakerNote(speaker)}`, providerOptions: cached },
      // Only the newest message carries a breakpoint (the API allows four); the next request reads up to it.
      messages: [...this.messages, { ...user, providerOptions: cached }],
      stopWhen: edits.stopWhen((steps) => steps.length >= 12 || !!steps.at(-1)?.toolCalls.some((call) => call.toolName === "stop")),
      // Without thinking, Haiku can be forced to call a tool, which skips the sentence it otherwise writes first.
      ...(thinkingOff && modelId.includes("haiku") ? { toolChoice: "required" as const } : {}),
      maxOutputTokens: 32000,
      providerOptions: { anthropic: updaterOptions(modelId) },
      tools: {
        ...edits.tools,
        stop: tool({
          description:
            "Ends this update. Call it once the file reflects the transcript: alone when nothing needs changing, or in the same response as your last edits.",
          inputSchema: z.object({}),
          execute: async () => "Stopped, unless another call in this response failed; then fix it and call stop again.",
        }),
      },
    });

    let timing: Record<string, number | string>;
    try {
      timing = await drain(session, runId, result, "updater");
      edits.assertApplied();
    } catch (error) {
      // Leave the conversation as it was: the same transcript comes back in the next run, and any edits this run
      // made reach the model as a changed file. Twice in a row, start the conversation over instead.
      this.knownText = null;
      if (++this.failedRuns >= 2) this.messages = [];
      throw error;
    }
    this.failedRuns = 0;
    // Every step's messages: result.response only has the last step's, which would drop the edit calls.
    const messages = await result.responseMessages;
    this.messages.push(user, ...messages);
    // The last request's input is the whole conversation so far.
    this.lastInputTokens = (await result.steps).at(-1)?.usage.inputTokens ?? 0;
    return timing;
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
 * first and is marked for the prompt cache, since it only grows between passes. `instruction` is a command typed by
 * the person running the session; a pass for one may take more rounds, since it can touch the whole map.
 */
export async function runReorganize(session: Session, runId: string, reason: string, instruction?: string) {
  const edits = editTools(session, runId, session.transcript.at(-1)?.start ?? 0, undefined, true);
  const result = streamText({
    model: apposModel(REORGANIZE_MODEL),
    instructions: { role: "system", content: `${REORGANIZE_INSTRUCTIONS}\n${speakerNote(session.speakerName)}`, providerOptions: cached },
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: `Transcript so far:\n${formatSegments([...session.transcript], session.speakerName)}`, providerOptions: cached },
          {
            type: "text",
            text: `${instruction ? commandNote(instruction) : `Why this pass: ${reason}`}\n\nCurrent contents of ${SUBJECTS_PATH}:\n${session.subjectsText}`,
          },
        ],
      },
    ],
    stopWhen: edits.stopWhen((steps) => steps.length >= (instruction ? 16 : 8) || !!steps.at(-1)?.toolCalls.some((call) => call.toolName === "stop")),
    maxOutputTokens: 32000,
    providerOptions: {
      anthropic: { thinking: { type: "adaptive", display: "summarized" }, effort: REORGANIZE_EFFORT, fallbacks: "default" },
    },
    tools: {
      ...edits.tools,
      stop: tool({
        description: "Ends this pass, alone or in the same response as your last edits.",
        inputSchema: z.object({}),
        execute: async () => "Stopped, unless another call in this response failed; then fix it and call stop again.",
      }),
    },
  });
  const timing = await drain(session, runId, result, "reorganize");
  edits.assertApplied();
  return timing;
}
