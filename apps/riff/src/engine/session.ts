import {
  type AgentRun,
  DEFAULT_SPEAKER_NAME,
  DEFAULT_UPDATER_MODEL,
  type ModelCall,
  type PointState,
  type Segment,
  type SegmentUpload,
  type SessionState,
  type SubjectsFile,
} from "@shared/protocol.ts";
import { subjectsFromFile } from "@shared/timeline.ts";
import type { Updater } from "./agent.ts";
import { findPointById, sessionMap } from "./points.ts";
import { LINK_WINDOW_SECONDS, linkFresh, repairLinks, stampEntry } from "./links.ts";
import { emptyFile, migrate, parse, type Stamp, serialize, unescapeQuotesIn } from "./subjects-file.ts";

/** During a long stretch with no finalized text, a run also starts each time the in-progress text grows this much. */
const PARTIAL_STEP_CHARS = 150;
/** The periodic reorganize pass (on unless REORGANIZE=off) runs after this many updater runs, */
const REORGANIZE = true;
const REORGANIZE_EVERY_RUNS = 15;
/** or once this long has passed since the last pass and at least a few runs changed the map. */
const REORGANIZE_EVERY_MS = 180_000;
const REORGANIZE_MIN_RUNS = 4;
/** How long a failed run holds off the next one, so a failing model call is not retried in a tight loop. */
const BACKOFF_MS = 5_000;
const MAX_RUNS = 50;

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Drops the oldest entries in place, so StateWire sends removals instead of the whole list. */
const keepLast = (list: unknown[], max: number) => {
  if (list.length > max) list.splice(0, list.length - max);
};

/**
 * Wakes the session later; backed by a Durable Object alarm, so a wake-up survives the object being evicted.
 * `waitUntil` keeps the object alive for background work that no request or alarm is waiting on.
 */
export type Scheduler = { setAlarm(scheduledTime: number): unknown; waitUntil?(promise: Promise<unknown>): void };

/** The owner's daily model spend (see usage-limits.ts). */
export type Budget = {
  /** Null while the owner may run more model calls today, else why not. */
  check(): Promise<string | null>;
  charge(call: ModelCall): void;
};

const initialSessionState = (): SessionState => ({
  subjectsText: serialize(emptyFile()),
  timeline: [],
  subjects: [],
  transcript: [],
  partial: null,
  runs: [],
  processed: 0,
  speakerName: DEFAULT_SPEAKER_NAME,
  updaterModel: DEFAULT_UPDATER_MODEL,
});

/** Picks up a stored snapshot, or starts empty when there is none. */
export function restoreSessionState(restored: unknown): SessionState {
  const initial = initialSessionState();
  if (typeof restored !== "object" || restored === null || Array.isArray(restored)) return initial;
  const state: SessionState = { ...initial, ...(restored as Partial<SessionState>) };
  // Fields older versions stored and nothing reads any more.
  for (const key of ["gates", "costUsd", "firstPendingAt"]) delete (state as Record<string, unknown>)[key];
  // Whatever was mid-sentence before the restart is stale; the browser sends a fresh one if talk continues.
  state.partial = null;
  // Files from before the timeline are converted, and the derived views are rebuilt from the file.
  // Text stored with doubly escaped quotes is cleaned up too.
  const file = unescapeQuotesIn(migrate(state.subjectsText));
  repairLinks(file, state.transcript);
  state.subjectsText = serialize(file);
  state.timeline = file.timeline;
  state.subjects = subjectsFromFile(file, state.transcript.at(-1)?.end ?? 0);
  // A run cut off by a restart will never finish; mark it failed instead of leaving it spinning.
  state.runs = state.runs.map((run) => {
    // Runs stored before costs were tracked have no calls.
    const withCalls = run.calls ? run : { ...run, calls: [] };
    return run.status === "queued" || run.status === "running"
      ? { ...withCalls, status: "error", endedAt: run.endedAt ?? Date.now(), error: "Interrupted when Riff closed." }
      : withCalls;
  });
  return state;
}

/**
 * The updater loop over one session's state: each run takes in everything said since the previous one, and at most
 * one runs at a time. `state` is the StateWire draft: every write to it is replicated to connected browsers and
 * persisted by the Durable Object.
 */
export class Session {
  private busy = false;
  /** After a failed run, the next one waits at least this long. */
  private backoffUntil = 0;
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
  /** Ids of stored segments, built on first use, so a retried upload is not stored twice. */
  private segmentIds: Set<string> | undefined;
  /** The daily limit stopped the updater; it says so once in the log, and catches up once there is room again. */
  private limited = false;
  /** While limited, the limit is looked up again at most once a minute. */
  private recheckAt = 0;
  private updater?: Updater;

  constructor(
    private readonly state: SessionState,
    private readonly scheduler: Scheduler,
    private readonly budget?: Budget,
  ) {}

  get subjectsText() {
    return this.state.subjectsText;
  }

  get subjects() {
    return this.state.subjects;
  }

  get transcript(): readonly Segment[] {
    return this.state.transcript;
  }

  /** When the earliest run still in the log started; for sessions from before creation times were recorded. */
  get firstRunAt(): number | undefined {
    return this.state.runs[0]?.startedAt;
  }

  setSubjects(text: string, data: SubjectsFile) {
    this.state.subjectsText = text;
    this.state.timeline = data.timeline;
    this.state.subjects = subjectsFromFile(data, this.sessionEnd());
  }

  /** Every subject with its points, as an outside agent reads the map. */
  map() {
    return sessionMap(this.state);
  }

  /**
   * Marks a point done, discarded or open again for the person. It goes through the file like the agents' edits, so
   * connected browsers see it like any other change. The updater is not told here: its next run finds the file changed
   * outside its conversation and reads it again. Null when no point has this id any more.
   */
  markPoint(pointId: string, state: PointState | "open") {
    const file = parse(this.state.subjectsText);
    // Found by id rather than by text, so of two points worded the same, the one asked for is marked.
    const entry = findPointById(file.timeline, pointId);
    if (!entry) return null;
    if (state === "open") delete entry.state;
    else entry.state = state;
    const text = serialize(file);
    this.setSubjects(text, parse(text));
    return this.map().flatMap((subject) => subject.points).find((point) => point.id === pointId) ?? null;
  }

  /** How far into the session the recording has got, final or in progress; uploads move it on as audio is recorded. */
  get recordedUntil() {
    return this.sessionEnd();
  }

  /** The latest moment heard, which is where the stretch being talked about now ends. */
  private sessionEnd() {
    return Math.max(this.state.transcript.at(-1)?.end ?? 0, this.state.partial?.end ?? 0);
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
    if (!this.state.timeline.some((e) => !e.segmentId && e.at >= from)) return;
    const file = parse(this.state.subjectsText);
    const changed = linkFresh(file, fresh, from);
    if (!changed) return;
    const before = this.state.subjectsText;
    const data = parse(serialize(file));
    this.setSubjects(serialize(data), data);
    this.updater?.acknowledge(before, this.state.subjectsText);
  }

  appendReasoning(runId: string, delta: string) {
    const run = this.run(runId);
    if (run) run.reasoning += delta;
  }

  addEdit(runId: string, edit: AgentRun["edits"][number]) {
    this.run(runId)?.edits.push(edit);
  }

  get speakerName() {
    return this.state.speakerName;
  }

  setSpeakerName(name: string) {
    this.state.speakerName = name;
  }

  get updaterModel() {
    return this.state.updaterModel;
  }

  /** Picks the model for the live updater; the next run starts a fresh conversation with it. */
  setUpdaterModel(model: string) {
    this.state.updaterModel = model;
  }

  /** Records one model request of a run, with its price. */
  addCall(runId: string, call: ModelCall) {
    this.run(runId)?.calls.push(call);
    this.budget?.charge(call);
  }

  /**
   * Takes one upload from the browser. Finals are appended once each (a segment whose id was already stored is
   * skipped), and the in-progress text replaces the previous one rather than adding to it.
   */
  receive({ segments, partial }: SegmentUpload) {
    this.segmentIds ??= new Set(this.state.transcript.flatMap((s) => (s.id ? [s.id] : [])));
    const fresh = segments.filter((s) => {
      if (!s.id) return true;
      if (this.segmentIds!.has(s.id)) return false;
      this.segmentIds!.add(s.id);
      return true;
    });
    if (fresh.length > 0) {
      this.state.transcript.push(...fresh);
      // The stretch being talked about now ends at the latest line.
      this.state.subjects = subjectsFromFile({ subjects: this.state.subjects, timeline: this.state.timeline }, this.sessionEnd());
      this.relink(fresh);
    }
    if (partial !== undefined) {
      const text = partial?.text.trim();
      if (text !== (this.state.partial?.text ?? undefined)) this.state.partial = text ? { ...partial!, text } : null;
    }
    if (fresh.length === 0 && partial === undefined) return;
    if (fresh.length > 0) this.waitingSince ??= Date.now();
    this.schedule();
  }

  /** Called when the Durable Object's alarm fires. */
  alarm() {
    return this.tick();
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
   * Starts a reorganize pass in the background (with `instruction`, one carrying out a command the person typed), as a run of its own alongside the updater; false when one is already
   * running. The updater keeps appending meanwhile, and hears about the pass's changes in its next message.
   *
   * `id` is the run's id, picked by the browser for a typed command so it can follow its own run and so a resend of the
   * same command (a lost response, a retry) starts nothing new: true when a run with that id already exists.
   */
  reorganize(reason: string, instruction?: string, id?: string) {
    if (id && this.run(id)) return true;
    if (this.reorganizing) return false;
    this.reorganizing = true;
    this.runsSinceReorganize = 0;
    this.lastReorganizeAt = Date.now();
    const runId = this.createRun(instruction ? `Command: ${instruction}` : `Reorganize: ${reason}`, id);
    this.patchRun(runId, { status: "running" });
    const done = import("./agent.ts")
      .then(({ runReorganize }) => runReorganize(this, runId, reason, instruction))
      .then(
        () => this.patchRun(runId, { status: "done", endedAt: Date.now() }),
        (error) => {
          console.error("[session] reorganize failed", error);
          this.patchRun(runId, { status: "error", endedAt: Date.now(), error: errorMessage(error) });
        },
      )
      .finally(() => {
        this.reorganizing = false;
        this.reorganizedText = this.state.subjectsText;
      });
    this.scheduler.waitUntil?.(done);
    return true;
  }

  /** Starts the periodic pass when enough updater runs have changed the map since the last one. */
  private maybeReorganize() {
    if (!REORGANIZE || this.reorganizing || this.state.subjectsText === this.reorganizedText) return;
    const due =
      this.runsSinceReorganize >= REORGANIZE_EVERY_RUNS ||
      (this.runsSinceReorganize >= REORGANIZE_MIN_RUNS && Date.now() - this.lastReorganizeAt >= REORGANIZE_EVERY_MS);
    if (due) this.reorganize(`a periodic review after ${this.runsSinceReorganize} live updates.`);
  }

  /** Whether a run with this id is in the session's (trimmed) run list. */
  hasRun(id: string) {
    return this.run(id) !== undefined;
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
  private partial(): Segment | null {
    return this.state.partial ? { ...this.state.partial } : null;
  }

  private async tick() {
    if (this.busy) return;
    if (Date.now() < this.backoffUntil) return this.schedule();
    if (!this.hasNewText()) return;
    if (this.limited && Date.now() < this.recheckAt) return;
    this.busy = true;
    const refused = await this.budget?.check().catch((error) => {
      console.error("[session] checking the usage limit failed", error);
      return null;
    });
    if (refused) {
      // The transcript keeps arriving and is kept; the map catches up on the first run once there is room again.
      if (!this.limited) {
        const runId = this.createRun("Daily usage limit");
        this.patchRun(runId, { status: "error", endedAt: Date.now(), error: refused });
      }
      this.limited = true;
      this.recheckAt = Date.now() + 60_000;
      this.busy = false;
      return;
    }
    this.limited = false;
    const pending = this.pending();
    const partial = this.partial();
    const upTo = this.state.transcript.length;
    const reason = pending.length > 0 ? "New transcript." : "More of a long stretch of talk.";
    const runId = this.createRun(reason);
    this.patchRun(runId, { upTo });
    if (this.waitingSince !== null) console.log(`[session] run started ${Date.now() - this.waitingSince}ms after its finalized text arrived`);
    this.waitingSince = null;

    try {
      const before = this.state.subjectsText;
      await this.update(runId, pending, partial);
      this.markProcessed(upTo, partial?.text.length ?? 0);
      if (this.state.subjectsText !== before) this.runsSinceReorganize++;
      this.maybeReorganize();
    } catch (error) {
      console.error("[session] run failed", error);
      this.backoffUntil = Date.now() + BACKOFF_MS;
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

  private createRun(reason: string, id: string = crypto.randomUUID()) {
    const run: AgentRun = {
      id,
      startedAt: Date.now(),
      reason,
      reasoning: "",
      edits: [],
      status: "queued",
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

  private async update(runId: string, pending: Segment[], partial: Segment | null) {
    const earlier = this.state.transcript.slice(0, this.state.processed).map((s) => ({ ...s }));

    this.patchRun(runId, { status: "running" });
    try {
      // Reading a session needs no model. Keep one conversation after the first update.
      if (!this.updater) {
        const { Updater } = await import("./agent.ts");
        this.updater = new Updater(this);
      }
      await this.updater.run(runId, pending, partial, earlier);
      this.patchRun(runId, { status: "done", endedAt: Date.now() });
    } catch (error) {
      this.patchRun(runId, { status: "error", endedAt: Date.now(), error: errorMessage(error) });
      throw error;
    }
  }
}
