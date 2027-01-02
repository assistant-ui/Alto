// Blueprints' Statewire host: its MCP server for agents, at the file's address + /mcp, and its state for the page, at
// /sw (StatewireHttp's stream and frames), served as the baseline app serves its host (@alto-os/sdk/statewire's
// statewireFile, with Alto's checks on who calls):
//
//   claude mcp add --transport http blueprints https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// On nomOS's Mac the file is reached through nomOS: `claude mcp add blueprints -- nomos blueprints mcp`.
//
//   State   { head }                                    the change feed's newest row: it moves with every change,
//                                                       and the page reads again when it does
//   Tools   list_blueprints {}                          each blueprint (no text), and the changes still open
//           read_blueprint { id, version? }              its text, its constraints, its open changes, its history,
//                                                       the gardener's record
//           list_proposals { status?, blueprint? }      changes, newest first
//           read_proposal { id }                        one change: its text, its conversation, and its unified diff
//           edit { blueprint?, kind?, text, reason, by?, base }   owner, editor: the whole new text and why, in one
//                                                       line; a spec's applies at once, a philosophy's waits for the
//                                                       owner
//           propose_constraint { blueprint, id?, text?, remove?, reason, by? }   owner, editor: a constraint to make,
//                                                       change or remove; it waits for the owner
//           remove_blueprint { id, reason, by? }        owner, editor: proposes removing a blueprint
//           revise { id, text, reason, by?, base? }     owner, editor: a change's new text after the owner's comment
//           reply { id, text, by? }                     owner, editor: words on a change, no new text
//           withdraw { id, by? }                        owner, editor: a proposal that waits
//           set_no_look { id, noLook, reason }          the owner's host only: edits need no look. Only the owner ends it, on the page
//           set_code { id, code }                       owner, editor: the code a blueprint describes
//           set_garden { id, garden }                   owner, editor: the gardener's record of its last look
//           list_reviews { blueprint? }                 hunch reviews, newest first, and trust per principle
//           read_review { id }                          one review, the owner's answers and misses, the principles
//           file_review { subject, philosophy, summary, hunches, needsSimon?, by? }   owner, editor: an agent's review
//                                                       of a change against a philosophy
//           wait_for_events { names?, cursor? }         statewire's: waits for any event below
//   Events  proposed   a proposal waits for the owner: new, or revised
//           decided    the owner acknowledged it, rejected it, commented, or removed the blueprint (open edits archived)
//           answered   the owner agreed or disagreed with a review's hunch
//           missed     the owner added a hunch a review missed
//
// No tool decides: acknowledging, rejecting and commenting are the owner's, on the page (the LiveWorker says who that is),
// and so are a review's answers and misses.
// Events live in the file's SQLite (@alto-os/sdk/statewire's fileEvents), so a cursor resumes after the LiveWorker restarts
// or upgrades. A change a command made names its caller (`by`), so the MCP session that made it doesn't hear it back.
//
// Hooks come from "react", which this package's build and `pnpm app:stub` read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { canWrite, statewireFile, type FileEvents, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { tool, useMcpEvent, useMcpServer } from "statewire/mcp";
import { STATUSES, type Change, type Proposal, type Status, type VersionMeta } from "./schema";
import type { Proposals } from "./proposals";
import { MOST_PROPOSALS, type Store } from "./store";
import { Refusal, byOf } from "./validate";
import { MOST_REVIEWS, type Reviews } from "./reviews";
import { REVIEW_SCHEMA, type Review } from "./reviews-schema";
import { notSaved } from "../../../shared/whole-commands";

/** The file as the MCP server reads and writes it. Blueprints gives it. */
interface BlueprintsFile {
  store: Store;
  proposals: Proposals;
  /** The file's events (@alto-os/sdk/statewire's fileEvents): the LiveWorker raises one for each change eventOf names. */
  events: FileEvents;
  /** Each change as it is recorded; returns the function that stops it. */
  onChange(listener: (change: Change) => void): () => void;
  /** A proposal with its notes, landing and diff, as GET /proposals/<id> answers it. */
  view(p: Proposal): unknown;
  reviews: Reviews;
  /** A review with its answers, misses and principles, as GET /reviews/<id> answers it; undefined for none. */
  review(id: number): Record<string, unknown> | undefined;
}


// A version lets an agent write over a blueprint (edit's base), so it is a receipt for having read it: an agent gets it only
// with the whole text it is of (alto-ui/as-seen). What names one without its text goes through one of these.

/** A change as lists carry it. */
const bare = ({ text: _text, version: _version, base: _base, ...p }: Proposal) => p;
/** A row of the change feed, as an agent's event. */
export function forAgent(c: Change): Change {
  const { version: _version, base: _base, ...data } = c.data;
  return { ...c, data };
}
/** A review: of the philosophy it judged against it says which, not the version. */
const bareReview = ({ philosophy: judged, ...r }: { philosophy: object }): Record<string, unknown> => {
  const { version: _version, ...philosophy } = judged as { version?: number };
  return { ...r, philosophy };
};
/** A blueprint's history as it stood at version `v`, the one whose text goes along; `newer`: more have come since (not how many: that would tell the newest one's number). */
const historyTo = (v: number, all: VersionMeta[]) => {
  const history = all.filter((h) => h.version <= v);
  return { history, ...(history.length < all.length && { newer: true }) };
};

/** The caller of the command whose store call runs now: the store tells of its changes synchronously, inside it. */
let caller: StatewireHost.Caller | undefined;

/** Who made the change the store tells of now: a command's caller, whose MCP session doesn't hear its event; else none. */
export const callerNow = (): StatewireHost.Caller | undefined => caller;

/** The MCP event a change raises: proposed when a proposal waits for the owner, decided when the owner decided, answered and missed when he reviewed a review. */
export function eventOf(c: Change): "proposed" | "decided" | "answered" | "missed" | undefined {
  if (c.kind === "proposed" || c.kind === "revised") return "proposed";
  if (c.kind === "acknowledged" || c.kind === "archived" || c.kind === "rejected" || c.kind === "returned") return "decided";
  if (c.kind === "answered" || c.kind === "missed") return c.kind;
  return undefined;
}

/** A store call, with a store refusal as MCP's, with its code. A command's names its caller (`by`): the events of the changes it makes skip that caller's MCP session. */
function run<T>(f: () => T, by?: StatewireHost.Caller): T {
  caller = by;
  try {
    return f();
  } catch (e) {
    if (e instanceof Refusal) throw new StatewireReject(e.message, { code: e.code });
    throw notSaved(e) ?? e;
  } finally {
    caller = undefined;
  }
}

const CHANGE = {
  type: "object",
  properties: {
    seq: { type: "integer" },
    at: { type: "integer", description: "When (ms)." },
    kind: { type: "string", description: "applied (an edit), proposed, revised, returned (the owner commented), acknowledged, archived (an edit closed without a look), rejected, withdrawn or replied." },
    blueprint: { type: "string" },
    proposal: { type: "integer" },
    data: { type: "object", description: "reason, by, status, revision; comment for returned, archived or rejected; for an acknowledged edit, count: how many of the blueprint's edits that look closed. Not the version: read_blueprint has that, with its text." },
  },
  required: ["seq", "at", "kind", "blueprint", "proposal", "data"],
} as const;

/** A review's change (proposal 0): what the owner said about it. */
const REVIEW_CHANGE = {
  ...CHANGE,
  properties: {
    ...CHANGE.properties,
    data: { type: "object", description: "review (its number), ref, title, complete (every hunch answered), answered, hunches; answered: hunch, principle, verdict, agree, note; missed: miss, text, principle." },
  },
} as const;

/** The file's Statewire host: its state for the page, and its MCP server. */
const BlueprintsHost = resource((file: BlueprintsFile) => {
  const [state] = useStatewireState(() => ({ head: file.store.head() }));
  const proposed = useMcpEvent({ description: "A proposal waits for the owner: a new one, or one its proposer revised.", payload: CHANGE });
  const decided = useMcpEvent({ description: "The owner decided on a change: acknowledged a proposal (it is the blueprint's next version), looked at a blueprint's edits (one acknowledged event closes all that waited, up to the version shown; data.count is how many), rejected a proposal, archived an edit by removing the blueprint, or commented on a proposal or an edit (it went back to its author).", payload: CHANGE });
  const answered = useMcpEvent({ description: "The owner agreed or disagreed with a hunch's verdict on a review (read_review).", payload: REVIEW_CHANGE });
  const missed = useMcpEvent({ description: "The owner added a hunch a review missed.", payload: REVIEW_CHANGE });
  const { emit: emitProposed } = proposed;
  const { emit: emitDecided } = decided;
  const { emit: emitAnswered } = answered;
  const { emit: emitMissed } = missed;
  useEffect(
    () => file.events.attach({ proposed: emitProposed, decided: emitDecided, answered: emitAnswered, missed: emitMissed }),
    [file, emitProposed, emitDecided, emitAnswered, emitMissed],
  );
  useEffect(() => file.onChange((c) => void (state.head = c.seq)), [file, state]);

  const commands = useStatewireCommands({
    edit(blueprint: string | undefined, kind: string | undefined, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors change blueprints here.", { code: "forbidden" });
      return run(() => {
        const p = file.proposals.edit({ blueprint, kind, text, reason, base, by: byOf(by, "an agent"), via: "mcp" });
        if (p.version === undefined) return { proposal: p.id, status: p.status };
        // Laid over a newer version than it read, the one it makes has words in it that the agent hasn't seen.
        return { proposal: p.id, status: p.status, ...(p.version === (base ?? 0) + 1 ? { version: p.version } : { merged: true, note: "Somebody had changed other lines since: they stay. Read it before you edit it again." }) };
      }, this.caller);
    },
    revise(id: number, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors revise here.", { code: "forbidden" });
      return run(() => {
        const p = file.proposals.revise(id, { text, reason, base, by: byOf(by, "an agent") });
        return { proposal: p.id, revision: p.revision, status: p.status };
      }, this.caller);
    },
    reply(id: number, text: string, by?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors reply here.", { code: "forbidden" });
      return run(() => ({ note: file.proposals.reply(id, { text, by: byOf(by, "an agent") }).id }), this.caller);
    },
    withdraw(id: number, by?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors withdraw here.", { code: "forbidden" });
      return run(() => ({ proposal: file.proposals.withdraw(id, byOf(by, "an agent")).id, status: "withdrawn" }), this.caller);
    },
    proposeConstraint(blueprint: string, id: number | undefined, text: string | undefined, remove: boolean | undefined, reason: string, by?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors propose constraints here.", { code: "forbidden" });
      return run(() => ({ proposal: file.proposals.constrain({ blueprint, id, text, remove, reason, by: byOf(by, "an agent"), via: "mcp", owner: false }).proposal!.id, status: "pending" }), this.caller);
    },
    remove(id: string, reason: string, by?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors propose removing a blueprint here.", { code: "forbidden" });
      return run(() => ({ proposal: file.proposals.remove(id, { reason, by: byOf(by, "an agent"), via: "mcp", owner: false }).proposal!.id, status: "pending" }), this.caller);
    },
    setNoLook(id: string, noLook: boolean, reason: string) {
      const { roles } = this.caller.claims as { roles: string[] };
      if (!roles.includes("owner") || !roles.includes("host")) throw new StatewireReject("Only the owner's host can change this setting through a tool.", { code: "forbidden" });
      return run(() => file.proposals.setNoLook(id, noLook, reason, "agent", "the host"), this.caller);
    },
    setCode(id: string, code: unknown) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors bind code here.", { code: "forbidden" });
      return run(() => ({ code: file.store.setCode(id, code) }), this.caller);
    },
    setGarden(id: string, garden: unknown) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors keep the gardener's record here.", { code: "forbidden" });
      return run(() => ({ garden: file.store.setGarden(id, garden) }), this.caller);
    },
    fileReview(review: Record<string, unknown>, by?: string) {
      if (!canWrite(this)) throw new StatewireReject("Only the file's owner and editors file reviews here.", { code: "forbidden" });
      return run(() => ({ review: file.reviews.file(review, byOf(by, "an agent"), "mcp") }), this.caller);
    },
  });

  const id = { type: "integer", description: "The proposal's number." } as const;
  const by = { type: "string", description: "Who you are, in a word or two (gardener, nom): the owner reads it next to the change." } as const;
  const mcp = useMcpServer({
    name: "blueprints",
    instructions:
      "Blueprints: the owner's philosophies (how they judge work) and the specs of their software (one Markdown text per system, written as how it is now). A spec keeps goals, shape and the decisions the owner cares about, in short plain sentences; details stay in the code. A spec is not a constraint. The only constraints are the records in a blueprint's constraints list (read_blueprint lists them): hard rules the owner made. Nothing else is one, not even their own words, and you never write one into a text. read_blueprint, then edit with the whole new text and a one-line reason (rewrite it in place: never append a log, and prefer cutting to adding). A spec's edit applies at once and the owner reads it as a diff. A philosophy's change waits for the owner as a proposal, and so do propose_constraint (when a constraint is missing, or one doesn't fit) and remove_blueprint. A comment from the owner sends a change back to you: read_proposal, then revise it or reply (or withdraw a proposal). None of these tools decides. When you review a change (a pull request or commits) against a philosophy, file_review it: each hunch quotes the opening words of one of its lines (or is not in the philosophy), with a verdict. list_reviews and read_review read reviews, the owner's answers and misses, and trust per principle; only the owner answers, on the page. set_garden keeps the gardener's own record of its last look at a blueprint. wait_for_events waits for proposed, decided, answered and missed.",
    tools: {
      list_blueprints: tool({
        description: `Every blueprint (its id, title, kind, the code it describes, how many changes wait) and the changes still open, newest first, at most ${MOST_PROPOSALS}: more says whether older ones are left out. read_blueprint has a text, and the version that edit asks for.`,
        parameters: { type: "object", properties: {} },
        annotations: { readOnlyHint: true },
        execute: () => {
          const { rows, more } = file.store.proposals({ status: "open" });
          return { blueprints: file.store.list().map(({ version: _v, ...bp }) => bp), open: rows.map(bare), more };
        },
      }),
      read_blueprint: tool({
        description: "A blueprint's text as it is now (or an older version), its constraints, its open changes and its history.",
        parameters: { type: "object", properties: { id: { type: "string", description: "Its id (harvest)." }, version: { type: "integer", description: "An older version." } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: ({ id: name, version }, { caller }) =>
          run(() => {
            const bp = file.store.get(name);
            const open = file.store.proposals({ status: "open", blueprint: name }).rows.map(bare);
            if (!bp) {
              if (open.length) return { id: name, version: 0, text: "", open, history: [] };
              throw new Refusal(404, "not-found", `No blueprint ${name}.`);
            }
            const v = version ?? bp.version;
            const text = file.store.versionText(name, v);
            if (text === undefined || v < 1) throw new Refusal(404, "no-version", `${name} has no version ${v}.`);
            if (version === undefined && canWrite({ caller } as StatewireHost.Ctx)) file.store.read(name);
            // The gardener's record names the version it last looked at, so it goes only with the text as it is now.
            return { id: name, title: bp.title, kind: bp.kind, noLook: bp.noLook, version: v, text, ...(!bp.text && { removed: true }), constraints: file.store.constraints(name).map(({ id: n, text: rule }) => ({ id: n, text: rule })), code: bp.code, open, ...historyTo(v, file.store.history(name)), ...(v === bp.version && bp.garden && { garden: bp.garden }) };
          }),
      }),
      list_proposals: tool({
        description: `Changes, newest first: open ones (pending: a proposal waiting for the owner; returned: back with the owner's comment) unless a status is named (applied: one group per spec waiting for a look). At most ${MOST_PROPOSALS}: more says whether older ones are left out.`,
        parameters: { type: "object", properties: { status: { type: "string", enum: ["open", "all", ...STATUSES] }, blueprint: { type: "string" } } },
        annotations: { readOnlyHint: true },
        execute: ({ status, blueprint }) => {
          const { rows, more } = file.store.proposals({ status: (status ?? "open") as Status, blueprint });
          return { proposals: rows.map(bare), more };
        },
      }),
      read_proposal: tool({
        description: "One change: its whole text, its conversation (the owner's comments, your replies), and its unified diff (an edit's: what it changed; a proposal's: what acknowledging it now would change).",
        parameters: { type: "object", properties: { id }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: ({ id: n }) =>
          run(() => {
            const p = file.store.proposal(n);
            if (!p) throw new Refusal(404, "not-found", `No proposal ${n}.`);
            const view = file.view(p) as Record<string, unknown> & { landing?: unknown };
            const { text, version, base } = p;
            // Its version where this is that version's text, and its base where the landing has the text of that.
            return { ...view, proposal: { ...bare(p), text, ...(version !== undefined && file.store.versionText(p.blueprint, version) === text && { version }), ...(view.landing !== undefined && { base }) } };
          }),
      }),
      edit: tool({
        description: "A blueprint's whole new text (or a new blueprint's, starting with its # title) and why, in one line. A spec's applies at once (status applied, or archived when no look is needed, and its version); a philosophy's waits for the owner (status pending). A text never holds a constraint (propose_constraint). Without base, or over lines that somebody has changed since, an edit of one that is there is refused. Answers its number.",
        parameters: {
          type: "object",
          properties: {
            blueprint: { type: "string", description: "The blueprint's id; for a new one, its id (from its title if left out)." },
            kind: { type: "string", enum: ["philosophy", "spec"], description: "A new blueprint's kind: philosophy (only the owner changes it) or spec (agents edit it)." },
            text: { type: "string", description: "The whole Markdown text, as how it is now: short, plain sentences." },
            reason: { type: "string", description: "Why, in one line." },
            by,
            base: { type: "integer", description: "The version you wrote it against, as read_blueprint answered it. A new blueprint needs none." },
          },
          required: ["text", "reason"],
          additionalProperties: false,
        },
        execute: ({ blueprint, kind, text, reason, by: who, base }, { caller }) => commands.as(caller).edit(blueprint, kind, text, reason, who, base),
      }),
      propose_constraint: tool({
        description: "Proposes one of a blueprint's constraints, a hard rule in a line: a new one (no id), a new wording of one (its id and text), or its removal (its id and remove). It waits for the owner: only an acknowledged proposal, or the owner directly, makes or changes one. Answers its number.",
        parameters: {
          type: "object",
          properties: {
            blueprint: { type: "string", description: "The blueprint's id (harvest)." },
            id: { type: "integer", description: "The constraint it changes or removes (read_blueprint lists them); none for a new one." },
            text: { type: "string", description: "The rule, in one line." },
            remove: { type: "boolean", description: "Remove the constraint named by id." },
            reason: { type: "string", description: "Why, in one line." },
            by,
          },
          required: ["blueprint", "reason"],
          additionalProperties: false,
        },
        execute: ({ blueprint, id: n, text, remove, reason, by: who }, { caller }) => commands.as(caller).proposeConstraint(blueprint, n, text, remove, reason, who),
      }),
      remove_blueprint: tool({
        description: "Proposes removing a blueprint (one that describes nothing any more): it waits for the owner, and its versions stay in its history. Answers its number.",
        parameters: { type: "object", properties: { id: { type: "string", description: "The blueprint's id." }, reason: { type: "string", description: "Why, in one line." }, by }, required: ["id", "reason"], additionalProperties: false },
        execute: ({ id: name, reason, by: who }, { caller }) => commands.as(caller).remove(name, reason, who),
      }),
      revise: tool({
        description: "A change's new whole text after the owner's comment: a proposal waits for them again (it may be revised before they get to it, too); a returned edit applies at once as the next version.",
        parameters: {
          type: "object",
          properties: { id, text: { type: "string" }, reason: { type: "string", description: "Why, in one line: what changed since." }, by, base: { type: "integer", description: "The version you wrote it against, as read_blueprint answered it. A returned edit needs it; a proposal's is its own unless you send one." } },
          required: ["id", "text", "reason"],
          additionalProperties: false,
        },
        execute: ({ id: n, text, reason, by: who, base }, { caller }) => commands.as(caller).revise(n, text, reason, who, base),
      }),
      reply: tool({
        description: "Words on a change, for the owner (an answer to their comment); its text stays as it is, and a returned change is answered.",
        parameters: { type: "object", properties: { id, text: { type: "string" }, by }, required: ["id", "text"], additionalProperties: false },
        execute: ({ id: n, text, by: who }, { caller }) => commands.as(caller).reply(n, text, who),
      }),
      withdraw: tool({
        description: "Takes back a proposal that waits (an edit is in effect: revise it or reply instead).",
        parameters: { type: "object", properties: { id, by }, required: ["id"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id: n, by: who }, { caller }) => commands.as(caller).withdraw(n, who),
      }),
      set_no_look: tool({
        description: "Only the owner's host can set this. On a spec used only by agents, archive waiting and future edits with a reason, which stays on its page. Only the owner can end it, on that page (false is refused while it is set). Proposals still need a decision.",
        parameters: { type: "object", properties: { id: { type: "string" }, noLook: { type: "boolean" }, reason: { type: "string" } }, required: ["id", "noLook", "reason"], additionalProperties: false },
        execute: ({ id: name, noLook, reason }, { caller }) => commands.as(caller).setNoLook(name, noLook, reason),
      }),
      set_code: tool({
        description: "The code a blueprint describes, which the gardener reads on main: repositories on GitHub and paths in each. Replaces what was set; an empty list unbinds it.",
        parameters: {
          type: "object",
          properties: {
            id: { type: "string", description: "The blueprint's id (harvest)." },
            code: {
              type: "array",
              items: { type: "object", properties: { repo: { type: "string", description: "owner/name" }, paths: { type: "array", items: { type: "string" } } }, required: ["repo", "paths"], additionalProperties: false },
            },
          },
          required: ["id", "code"],
          additionalProperties: false,
        },
        annotations: { idempotentHint: true },
        execute: ({ id: name, code }, { caller }) => commands.as(caller).setCode(name, code),
      }),
      set_garden: tool({
        description: "The gardener's own record of its last look at a blueprint (what it read, when, at which commit), as an object it shapes itself; read_blueprint answers it with the text as it is now. Replaces what was set. Never part of the text.",
        parameters: { type: "object", properties: { id: { type: "string", description: "The blueprint's id (harvest)." }, garden: { type: "object", additionalProperties: true } }, required: ["id", "garden"], additionalProperties: false },
        annotations: { idempotentHint: true },
        execute: ({ id: name, garden }, { caller }) => commands.as(caller).setGarden(name, garden),
      }),
      list_reviews: tool({
        description: `Hunch reviews, newest first (each without its hunches), at most ${MOST_REVIEWS}: more says whether older ones are left out. And trust per principle over its last reviews: how often the owner agreed. blueprint: only those judged against that philosophy.`,
        parameters: { type: "object", properties: { blueprint: { type: "string", description: "A philosophy's id." } } },
        annotations: { readOnlyHint: true },
        execute: ({ blueprint }) => ({ ...file.reviews.list(blueprint), trust: file.reviews.trust(blueprint) }),
      }),
      read_review: tool({
        description: "One review: its hunches, the owner's answers (agree or not, per hunch) and misses (hunches it didn't have), and the principles of its philosophy.",
        parameters: { type: "object", properties: { id: { type: "integer", description: "The review's number." } }, required: ["id"] },
        annotations: { readOnlyHint: true },
        execute: ({ id: n }) =>
          run(() => {
            const review = file.review(n);
            if (!review) throw new Refusal(404, "not-found", `No review ${n}.`);
            return { ...review, review: bareReview(review.review as Review) };
          }),
      }),
      file_review: tool({
        description: "Files your review of one change against a philosophy: first write each hunch (a suspicion the philosophy raises about the change), then check it against the code for its verdict. Each hunch quotes the opening words of one line of the philosophy as it is now. The owner answers each hunch on the page. Answers the review.",
        parameters: { type: "object", properties: { ...REVIEW_SCHEMA, by }, required: ["subject", "philosophy", "summary", "hunches"], additionalProperties: false },
        execute: ({ by: who, ...review }, { caller }) => commands.as(caller).fileReview(review, who),
      }),
    },
    events: { proposed, decided, answered, missed },
    eventStore: file.events.store,
  });
  return { state, commands, mcp };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const blueprintsHost = (file: BlueprintsFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => BlueprintsHost(file), env, sql);
