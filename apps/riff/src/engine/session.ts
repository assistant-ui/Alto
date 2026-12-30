import { errorText } from "alto-ui/error-text";
import {
  type AgentRun,
  DEFAULT_UPDATER_MODEL,
  type ModelCall,
  type Segment,
  type SessionState,
  type Utterance,
} from "../../shared/protocol.ts";
import type { Updater } from "./agent.ts";
import { LINK_WINDOW_SECONDS, linkFresh, repairLinks, stampEntry } from "./links.ts";
import { emptyFile, parse, type Stamp, serialize, tidy } from "./subjects-file.ts";

/** During a long stretch with no finalized text, a run also starts each time the in-progress text grows this much. */
const PARTIAL_STEP_CHARS = 150;
/** The periodic reorganize pass runs after this many updater runs, */
const REORGANIZE_EVERY_RUNS = 15;
/** or once this long has passed since the last pass and at least a few runs changed the map. */
const REORGANIZE_EVERY_MS = 180_000;
const REORGANIZE_MIN_RUNS = 4;
/** A failed run holds off the next one this long, doubling with each failure in a row, */
const BACKOFF_MS = 5_000;
/** up to this; the updater never gives up, so it catches up once the model answers again. */
const MAX_BACKOFF_MS = 300_000;
/** AI errors only the person can fix (AI isn't set up, is turned off for Riff, or is over its daily limit): waited on at least this long, or tried again when they come back to the page. */
const SETUP_BACKOFF_MS = 60_000;
export const AI_SETUP_ERRORS = new Set(["not-configured", "denied", "over-limit"]);
export const MAX_RUNS = 50;

const errorCode = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? { errorCode: code } : {};
};

/** The error of a run that was still going in the copy a page opened to write: its own page closed, or is another device's and still at it. */
export const INTERRUPTED = "Interrupted when Riff closed.";

/** Drops the oldest entries in place. */
export const keepLast = (list: unknown[], max: number) => {
  if (list.length > max) list.splice(0, list.length - max);
};

/** Wakes the session later: Recording's timer, which lives as long as the page. */
type Scheduler = { setAlarm(scheduledTime: number): unknown };

const initialSessionState = (): SessionState => ({
  subjectsText: serialize(emptyFile()),
  transcript: [],
  partial: null,
  runs: [],
  processed: 0,
  updaterModel: DEFAULT_UPDATER_MODEL,
  failing: null,
});

/**
 * Picks up a stored snapshot, or starts empty when there is none. `live`: another tab is running the recording, so a
 * run it shows as running still is.
 */
export function restoreSessionState(restored: unknown, live = false): SessionState {
  const initial = initialSessionState();
  if (typeof restored !== "object" || restored === null || Array.isArray(restored)) return initial;
  const stored = restored as Partial<SessionState>;
  // Only the fields Riff keeps; whatever was mid-sentence when the page closed is stale, so `partial` starts empty.
  const state: SessionState = {
    ...initial,
    ...(stored.subjectsText !== undefined && { subjectsText: stored.subjectsText }),
    ...(stored.transcript && { transcript: stored.transcript }),
    ...(stored.runs && { runs: stored.runs }),
    ...(stored.processed !== undefined && { processed: stored.processed }),
    ...(stored.updaterModel && { updaterModel: stored.updaterModel }),
  };
  const file = parse(state.subjectsText);
  if (repairLinks(file, state.transcript)) {
    tidy(file);
    state.subjectsText = serialize(file);
  }
  // A run cut off by the page closing will never finish; mark it failed instead of leaving it spinning.
  if (live) return state;
  state.runs = state.runs.map((run) =>
    run.status === "running" ? { ...run, status: "error", endedAt: run.endedAt ?? Date.now(), error: INTERRUPTED } : run,
  );
  return state;
}

/**
 * The updater loop over one recording's state: each run takes in everything said since the previous one, and at most
 * one runs at a time. `state` is Recording's watched state: every write to it re-renders the page and is saved.
 */
export class Session {
  private busy = false;
  /** After a failed run, the next one waits at least until then. */
  private backoffUntil = 0;
  /** Updater runs that failed in a row. */
  private failures = 0;
  /** The updater run that failed last, while no updater run has succeeded since: the next try takes its place. */
  private failedRun: string | null = null;
  /** Length of the in-progress text the last run saw; it only starts another run once it has grown well past this. */
  private seenPartialChars = 0;
  private reorganizing = false;
  /** Updater runs that changed the map since the last reorganize pass. */
  private runsSinceReorganize = 0;
  private lastReorganizeAt = Date.now();
  /** The file as the last pass left it, so an unchanged map is not reviewed again. */
  private reorganizedText: string | null = null;
  /** When the oldest finalized text not yet in a run arrived, for the log line that shows how long it waited. */
  private waitingSince: number | null = null;
  private updater?: Updater;

  constructor(
    private readonly state: SessionState,
    private readonly scheduler: Scheduler,
  ) {}

  get subjectsText() {
    return this.state.subjectsText;
  }

  get transcript(): readonly Segment[] {
    return this.state.transcript;
  }

  setSubjects(text: string) {
    this.state.subjectsText = text;
  }

  /** Where an entry made now goes on the timeline (see stampEntry). */
  stamp(at: number | undefined, fallback: number, text?: string): Stamp {
    return stampEntry(this.state.transcript, this.state.partial, at, fallback, text);
  }

  /**
   * Links entries stamped while their words were still being spoken to the lines those words became. Changes only
   * links and times, which the updater does not need to hear about.
   */
  private relink(fresh: Segment[]) {
    const from = fresh[0]!.start - LINK_WINDOW_SECONDS;
    const file = parse(this.state.subjectsText);
    if (!file.timeline.some((e) => !e.segmentId && e.at >= from)) return;
    if (!linkFresh(file, fresh, from, this.state.transcript)) return;
    // A linked entry takes its line's time, which can move it past its neighbours.
    tidy(file);
    const before = this.state.subjectsText;
    this.setSubjects(serialize(file));
    this.updater?.acknowledge(before, this.state.subjectsText);
  }

  appendReasoning(runId: string, delta: string) {
    const run = this.run(runId);
    if (run) run.reasoning += delta;
  }

  addEdit(runId: string, edit: AgentRun["edits"][number]) {
    this.run(runId)?.edits.push(edit);
  }

  /** The last `count` edits aren't on the map: their response was rolled back. */
  rolledBack(runId: string, count: number) {
    for (const edit of this.run(runId)?.edits.slice(-count) ?? []) edit.ok = false;
  }

  get updaterModel() {
    return this.state.updaterModel;
  }

  /** Picks the model for the live updater; the next run starts a fresh conversation with it. */
  setUpdaterModel(model: string) {
    this.state.updaterModel = model;
    this.retry();
  }

  /** Records one model request of a run, with its price. */
  addCall(runId: string, call: ModelCall) {
    this.run(runId)?.calls.push(call);
  }

  /** Appends newly finalized lines. One that comes from a copy of this recording keeps its id, which tells it is the same. */
  addLines(lines: (Utterance & { id?: string })[]) {
    if (lines.length === 0) return;
    const fresh = lines.map((line) => ({ ...line, id: line.id ?? crypto.randomUUID() }));
    this.state.transcript.push(...fresh);
    this.relink(fresh);
    this.waitingSince ??= Date.now();
    this.schedule();
  }

  /** Replaces the words still being spoken (null once nothing is). */
  setPartial(partial: Utterance | null) {
    const text = partial?.text.trim();
    if (text === (this.state.partial?.text ?? undefined)) return;
    this.state.partial = text ? { ...partial!, text } : null;
    this.schedule();
  }

  /**
   * While runs are failing, tries again now instead of at the end of the wait: Try again, recording again, picking a
   * model, or the person coming back to the page (from Alto Settings, say). The wait keeps growing if it fails again.
   */
  retry() {
    if (!this.state.failing) return;
    this.backoffUntil = 0;
    this.schedule();
  }

  /** Wakes the session right away when there is something for a run, unless one is busy; it checks again when done. */
  schedule() {
    if (this.busy || !this.hasNewText()) return;
    void this.scheduler.setAlarm(Math.max(Date.now(), this.backoffUntil));
  }

  /** New finalized text, or in-progress text that has grown enough since the last run to be worth another. */
  private hasNewText() {
    return (
      this.state.transcript.length > this.state.processed ||
      (this.state.partial?.text.length ?? 0) >= this.seenPartialChars + PARTIAL_STEP_CHARS
    );
  }

  /**
   * Starts a reorganize pass in the background (with `instruction`, one carrying out a command the person typed), as a
   * run of its own alongside the updater, and gives its id; false when one is already running. The updater keeps appending meanwhile, and
   * hears about the pass's changes in its next message.
   */
  reorganize(reason: string, instruction?: string) {
    if (this.reorganizing) return false;
    this.reorganizing = true;
    this.runsSinceReorganize = 0;
    this.lastReorganizeAt = Date.now();
    // Undo is for the latest pass only: one copy of the map is kept, not one per run in the log.
    for (const run of this.state.runs) if (run.before !== undefined) Object.assign(run, { before: undefined, after: undefined });
    const before = this.state.subjectsText;
    const runId = this.createRun(instruction ? `Command: ${instruction}` : `Reorganize: ${reason}`);
    void import("./agent.ts")
      .then(({ runReorganize }) => runReorganize(this, runId, reason, instruction))
      .then(
        () => this.patchRun(runId, { status: "done", endedAt: Date.now() }),
        (error) => {
          console.error("[session] reorganize failed", error);
          this.patchRun(runId, { status: "error", endedAt: Date.now(), error: errorText(error), ...errorCode(error) });
        },
      )
      .finally(() => {
        this.reorganizing = false;
        this.reorganizedText = this.state.subjectsText;
        // Undo puts back the map from before the pass, so only a pass no updater run changed the map alongside.
        const alone = !this.busy && this.runsSinceReorganize === 0;
        if (alone && this.state.subjectsText !== before) this.patchRun(runId, { before, after: this.state.subjectsText });
      });
    return runId;
  }

  /**
   * Puts the map back as it was before the latest reorganize pass, while it is still as that pass left it. The updater
   * hears of it as of any change outside its conversation: it last knew either map, and is told only if it knew the
   * pass's.
   */
  undoReorganize() {
    const run = this.state.runs.find((r) => r.after === this.state.subjectsText);
    if (this.reorganizing || run?.before === undefined) return;
    this.setSubjects(run.before);
    Object.assign(run, { before: undefined, after: undefined });
  }

  /** Starts the periodic pass when enough updater runs have changed the map since the last one. */
  private maybeReorganize() {
    if (this.reorganizing || this.state.subjectsText === this.reorganizedText) return;
    const due =
      this.runsSinceReorganize >= REORGANIZE_EVERY_RUNS ||
      (this.runsSinceReorganize >= REORGANIZE_MIN_RUNS && Date.now() - this.lastReorganizeAt >= REORGANIZE_EVERY_MS);
    if (due) this.reorganize(`a periodic review after ${this.runsSinceReorganize} live updates.`);
  }

  private run(id: string) {
    // Look runs up by id every time: trimming the list shifts indexes under any proxy held from earlier.
    return this.state.runs.find((r) => r.id === id);
  }

  /** Plain copies of the finalized segments the updater has not taken in yet, safe to hold across awaits. */
  private pending(): Segment[] {
    return this.state.transcript.slice(this.state.processed).map((s) => ({ ...s }));
  }

  /** A plain copy of the in-progress text, if any. */
  private partial(): Utterance | null {
    return this.state.partial ? { ...this.state.partial } : null;
  }

  /** Runs the updater once, when the timer schedule() set fires. */
  async tick() {
    if (this.busy) return;
    if (Date.now() < this.backoffUntil) return this.schedule();
    if (!this.hasNewText()) return;
    this.busy = true;
    const pending = this.pending();
    const partial = this.partial();
    const from = this.state.processed;
    const upTo = this.state.transcript.length;
    const reason = pending.length > 0 ? "New transcript." : "More of a long stretch of talk.";
    const runId = this.createRun(reason, true);
    if (this.waitingSince !== null) console.log(`[session] run started ${Date.now() - this.waitingSince}ms after its finalized text arrived`);
    this.waitingSince = null;

    try {
      const before = this.state.subjectsText;
      await this.update(runId, pending, partial);
      // Only a run that succeeds counts as having read its lines; after a failure the next run reads them again.
      this.patchRun(runId, { from, upTo });
      this.markProcessed(upTo, partial?.text.length ?? 0);
      this.failures = 0;
      this.failedRun = null;
      this.state.failing = null;
      if (this.state.subjectsText !== before) this.runsSinceReorganize++;
      this.maybeReorganize();
    } catch (error) {
      console.error("[session] run failed", error);
      this.failures++;
      this.failedRun = runId;
      const { errorCode: code } = errorCode(error);
      const doubled = Math.min(MAX_BACKOFF_MS, BACKOFF_MS * 2 ** (this.failures - 1));
      this.backoffUntil = Date.now() + (code && AI_SETUP_ERRORS.has(code) ? Math.max(SETUP_BACKOFF_MS, doubled) : doubled);
      this.state.failing = { error: errorText(error), ...(code ? { errorCode: code } : {}) };
    } finally {
      this.busy = false;
      this.schedule();
    }
  }

  /**
   * Marks the finalized segments up to `upTo` as taken in. The in-progress text a run saw is not marked: it comes
   * back as finals later, and the updater is told that text it already saw in progress may reappear.
   */
  private markProcessed(upTo: number, seenPartialChars: number) {
    this.state.processed = upTo;
    this.seenPartialChars = seenPartialChars;
  }

  /**
   * Starts a run in the log. An updater run (`retry`) that follows a failed updater run takes that run's place and
   * counts the try, so a failing streak is one run however long it lasts and can't push earlier runs out of the log.
   */
  private createRun(reason: string, retry = false) {
    const last = this.state.runs.at(-1);
    if (retry && last && last.status === "error" && last.id === this.failedRun) {
      // Its edits stay in the map and its calls were paid for: the next try adds to both.
      Object.assign(last, { startedAt: Date.now(), endedAt: undefined, reason, reasoning: "", status: "running", error: undefined, errorCode: undefined, tries: (last.tries ?? 1) + 1 });
      return last.id;
    }
    const run: AgentRun = {
      id: crypto.randomUUID(),
      n: (this.state.runs.at(-1)?.n ?? 0) + 1,
      startedAt: Date.now(),
      reason,
      reasoning: "",
      edits: [],
      status: "running",
      calls: [],
    };
    this.state.runs.push(run);
    keepLast(this.state.runs, MAX_RUNS);
    return run.id;
  }

  private patchRun(id: string, patch: Partial<AgentRun>) {
    const run = this.run(id);
    if (run) Object.assign(run, patch);
  }

  private async update(runId: string, pending: Segment[], partial: Utterance | null) {
    const earlier = this.state.transcript.slice(0, this.state.processed).map((s) => ({ ...s }));
    try {
      // Reading a session needs no model. Keep one conversation after the first update.
      if (!this.updater) {
        const { Updater } = await import("./agent.ts");
        this.updater = new Updater(this);
      }
      await this.updater.run(runId, pending, partial, earlier);
      this.patchRun(runId, { status: "done", endedAt: Date.now() });
    } catch (error) {
      this.patchRun(runId, { status: "error", endedAt: Date.now(), error: errorText(error), ...errorCode(error) });
      throw error;
    }
  }
}
