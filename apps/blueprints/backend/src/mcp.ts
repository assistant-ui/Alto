// Blueprints' Statewire host: its MCP server for agents, at the file's address + /mcp, and its state for the page, at
// /sw (StatewireHttp's stream and frames), on statewire's host with appOS's checks on who calls (appos-statewire), as
// Harvest's MCP server is (apps/harvest/backend/src/mcp.ts):
//
//   claude mcp add --transport http blueprints https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// On nomOS's Mac the file is reached through nomOS: `claude mcp add blueprints -- nomos blueprints mcp`.
//
//   State   { head }                                    the change feed's newest row: it moves with every change,
//                                                       and the page reads again when it does (main.tsx)
//   Tools   list_blueprints {}                          each blueprint (no text), and the changes still open
//           read_blueprint { id, version? }              its text, its constraints, its open changes, its history
//           list_proposals { status?, blueprint? }      changes, newest first
//           read_proposal { id }                        one change: its text, its conversation, and its unified diff
//           edit { blueprint?, kind?, text, reason, by?, base? }   owner, editor: the whole new text and why, in one
//                                                       line; a spec's applies at once, a philosophy's waits for the
//                                                       owner
//           propose_constraint { blueprint, id?, text?, remove?, reason, by? }   owner, editor: a constraint to make,
//                                                       change or remove; it waits for the owner
//           remove_blueprint { id, reason, by? }        owner, editor: proposes removing a blueprint
//           revise { id, text, reason, by?, base? }     owner, editor: a change's new text after the owner's comment
//           reply { id, text, by? }                     owner, editor: words on a change, no new text
//           withdraw { id, by? }                        owner, editor: a proposal that waits
//           set_code { id, code }                       owner, editor: the code a blueprint describes
//           wait_for_events { names?, cursor? }         statewire's: waits for `proposed` or `decided`
//   Events  proposed   a proposal waits for the owner: new, or revised
//           decided    the owner acknowledged it, rejected it, or commented (it went back to its author)
//
// No tool decides: acknowledging, rejecting and commenting are the owner's, on the page (index.ts says who that is).
// Events live in the file's SQLite (appos-statewire's mcpEventStore), so a cursor resumes after the LiveWorker restarts
// or upgrades. A change a command made names its caller (`by`), so the MCP session that made it doesn't hear it back.
//
// Hooks come from "react", which aui-build (this package's build) and the tests (vitest.config.ts) read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { appOSStatewireOptions, type AppOSAuth } from "appos-statewire/server";
import { statewire, StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useMcpEvent, useMcpServer, waitForEvents, type StatewireMcp } from "statewire/mcp";
import { tool } from "toolport";
import { Refusal, STATUSES, byOf, type Change, type Proposal, type Status, type Store } from "./store";

/** The file as the MCP server reads and writes it. Blueprints (index.ts) gives it. */
export interface BlueprintsFile {
  store: Store;
  /** Where the events are kept (appos-statewire's mcpEventStore). */
  events: StatewireMcp.EventStore;
  /** Each change as it is recorded; returns the function that stops it. */
  onChange(listener: (change: Change) => void): () => void;
  /** A proposal with its notes, landing and diff, as GET /proposals/<id> answers it. */
  view(p: Proposal): unknown;
}

const callerOf = (ctx: StatewireHost.Ctx) => ctx.caller.auth as AppOSAuth;
const canWrite = (caller: AppOSAuth) => caller.roles.includes("owner") || caller.roles.includes("editor");

/** The caller of the command whose store call runs now: the store tells of its changes synchronously, inside it. */
let caller: StatewireHost.Caller | undefined;

/** A store call, with a store refusal as MCP's, with its code. A command's names its caller (`by`): the events of the changes it makes skip that caller's MCP session. */
function run<T>(f: () => T, by?: StatewireHost.Caller): T {
  caller = by;
  try {
    return f();
  } catch (e) {
    if (e instanceof Refusal) throw new StatewireReject(e.message, { code: e.code });
    throw e;
  } finally {
    caller = undefined;
  }
}

const CHANGE = {
  type: "object",
  properties: {
    seq: { type: "integer" },
    at: { type: "integer", description: "When (ms)." },
    kind: { type: "string", description: "applied (an edit), proposed, revised, returned (the owner commented), acknowledged, rejected, withdrawn or replied." },
    blueprint: { type: "string" },
    proposal: { type: "integer" },
    data: { type: "object", description: "reason, by, status, revision, base; comment for returned or rejected; version for applied, acknowledged and a returned edit." },
  },
  required: ["seq", "at", "kind", "blueprint", "proposal", "data"],
} as const;

const BlueprintsHost = resource((file: BlueprintsFile) => {
  const [state] = useStatewireState(() => ({ head: file.store.head() }));
  const proposed = useMcpEvent({ description: "A proposal waits for the owner: a new one, or one its proposer revised.", payload: CHANGE });
  const decided = useMcpEvent({ description: "The owner decided on a change: acknowledged a proposal (it is the blueprint's next version), rejected it, or commented on a proposal or an edit (it went back to its author).", payload: CHANGE });
  const { emit: emitProposed } = proposed;
  const { emit: emitDecided } = decided;
  useEffect(
    () =>
      file.onChange((c) => {
        state.head = c.seq;
        const by = caller && { by: caller };
        if (c.kind === "proposed" || c.kind === "revised") emitProposed(c, by);
        else if (c.kind === "acknowledged" || c.kind === "rejected" || c.kind === "returned") emitDecided(c, by);
      }),
    [file, state, emitProposed, emitDecided],
  );

  const commands = useStatewireCommands({
    edit(blueprint: string | undefined, kind: string | undefined, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors change blueprints here.", { code: "forbidden" });
      return run(() => {
        const p = file.store.edit({ blueprint, kind, text, reason, base, by: byOf(by, "an agent"), via: "mcp" });
        return { proposal: p.id, status: p.status, ...(p.version !== undefined && { version: p.version }) };
      }, this.caller);
    },
    revise(id: number, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors revise here.", { code: "forbidden" });
      return run(() => {
        const p = file.store.revise(id, { text, reason, base, by: byOf(by, "an agent") });
        return { proposal: p.id, revision: p.revision, status: p.status };
      }, this.caller);
    },
    reply(id: number, text: string, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors reply here.", { code: "forbidden" });
      return run(() => ({ note: file.store.reply(id, { text, by: byOf(by, "an agent") }).id }), this.caller);
    },
    withdraw(id: number, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors withdraw here.", { code: "forbidden" });
      return run(() => ({ proposal: file.store.withdraw(id, byOf(by, "an agent")).id, status: "withdrawn" }), this.caller);
    },
    proposeConstraint(blueprint: string, id: number | undefined, text: string | undefined, remove: boolean | undefined, reason: string, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors propose constraints here.", { code: "forbidden" });
      return run(() => ({ proposal: file.store.constrain({ blueprint, id, text, remove, reason, by: byOf(by, "an agent"), via: "mcp", owner: false }).proposal!.id, status: "pending" }), this.caller);
    },
    remove(id: string, reason: string, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors propose removing a blueprint here.", { code: "forbidden" });
      return run(() => ({ proposal: file.store.remove(id, { reason, by: byOf(by, "an agent"), via: "mcp", owner: false }).proposal!.id, status: "pending" }), this.caller);
    },
    setCode(id: string, code: unknown) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors bind code here.", { code: "forbidden" });
      return run(() => ({ code: file.store.setCode(id, code) }), this.caller);
    },
  });

  const id = { type: "integer", description: "The proposal's number." } as const;
  const by = { type: "string", description: "Who you are, in a word or two (gardener, nom): the owner reads it next to the change." } as const;
  const mcp = useMcpServer(
    { state, commands },
    {
      name: "blueprints",
      instructions:
        "Blueprints: the owner's philosophies (how they judge work) and the specs of their software (one Markdown text per system, written as how it is now). A spec keeps goals, shape and the decisions the owner cares about, in short plain sentences; details stay in the code. A spec is not a constraint. The only constraints are the records in a blueprint's constraints list (read_blueprint lists them): hard rules the owner made. Nothing else is one, not even his own words, and you never write one into a text. read_blueprint, then edit with the whole new text and a one-line reason (rewrite it in place: never append a log, and prefer cutting to adding). A spec's edit applies at once and the owner reads it as a diff. A philosophy's change waits for the owner as a proposal, and so do propose_constraint (when a constraint is missing, or one doesn't fit) and remove_blueprint. A comment from the owner sends a change back to you: read_proposal, then revise it or reply (or withdraw a proposal). None of these tools decides. wait_for_events waits for proposed and decided.",
      tools: {
        list_blueprints: tool({
          description: "Every blueprint (its id, title, kind, version, the code it describes, how many changes wait) and the changes still open.",
          parameters: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
          execute: () => ({ blueprints: file.store.list(), open: file.store.proposals({ status: "open" }).map(({ text: _t, ...p }) => p) }),
        }),
        read_blueprint: tool({
          description: "A blueprint's text as it is now (or an older version), its constraints, its open changes and its history.",
          parameters: { type: "object", properties: { id: { type: "string", description: "Its id (harvest)." }, version: { type: "integer", description: "An older version." } }, required: ["id"] },
          annotations: { readOnlyHint: true },
          execute: ({ id: name, version }) =>
            run(() => {
              const bp = file.store.get(name);
              const open = file.store.proposals({ status: "open", blueprint: name }).map(({ text: _t, ...p }) => p);
              if (!bp) {
                if (open.length) return { id: name, version: 0, text: "", open, history: [] };
                throw new Refusal(404, "not-found", `No blueprint ${name}.`);
              }
              const v = version ?? bp.version;
              const text = file.store.versionText(name, v);
              if (text === undefined || v < 1) throw new Refusal(404, "no-version", `${name} has versions 1 to ${bp.version}.`);
              if (version === undefined) file.store.read(name);
              return { id: name, title: bp.title, kind: bp.kind, version: v, current: bp.version, text, ...(!bp.text && { removed: true }), constraints: file.store.constraints(name).map(({ id: n, text: rule }) => ({ id: n, text: rule })), code: bp.code, open, history: file.store.history(name) };
            }),
        }),
        list_proposals: tool({
          description: "Changes, newest first: open ones (pending: a proposal waiting for the owner; returned: back with the owner's comment) unless a status is named (applied: edits in effect).",
          parameters: { type: "object", properties: { status: { type: "string", enum: ["open", "all", ...STATUSES] }, blueprint: { type: "string" } } },
          annotations: { readOnlyHint: true },
          execute: ({ status, blueprint }) => ({ proposals: file.store.proposals({ status: (status ?? "open") as Status, blueprint }).map(({ text: _t, ...p }) => p) }),
        }),
        read_proposal: tool({
          description: "One change: its whole text, its conversation (the owner's comments, your replies), and its unified diff (an edit's: what it changed; a proposal's: what acknowledging it now would change).",
          parameters: { type: "object", properties: { id }, required: ["id"] },
          annotations: { readOnlyHint: true },
          execute: ({ id: n }) => {
            const p = file.store.proposal(n);
            if (!p) throw new Error("No such proposal.");
            return file.view(p) as Record<string, unknown>;
          },
        }),
        edit: tool({
          description: "A blueprint's whole new text (or a new blueprint's, starting with its # title) and why, in one line. A spec's applies at once (status applied, its version); a philosophy's waits for the owner (status pending). A text never holds a constraint (propose_constraint). Answers its number.",
          parameters: {
            type: "object",
            properties: {
              blueprint: { type: "string", description: "The blueprint's id; for a new one, its id (from its title if left out)." },
              kind: { type: "string", enum: ["philosophy", "spec"], description: "A new blueprint's kind: philosophy (only the owner changes it) or spec (agents edit it)." },
              text: { type: "string", description: "The whole Markdown text, as how it is now: short, plain sentences." },
              reason: { type: "string", description: "Why, in one line." },
              by,
              base: { type: "integer", description: "The version you wrote it against (default: the one there is now; 0 for a new blueprint)." },
            },
            required: ["text", "reason"],
          },
          execute: ({ blueprint, kind, text, reason, by: who, base }, { commands }) => commands.edit(blueprint, kind, text, reason, who, base),
        }),
        propose_constraint: tool({
          description: "Proposes one of a blueprint's constraints, a hard rule in a line: a new one (no id), a new wording of one (its id and text), or its removal (its id and remove). It waits for the owner: only an acknowledged proposal, or the owner himself, makes or changes one. Answers its number.",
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
          },
          execute: ({ blueprint, id: n, text, remove, reason, by: who }, { commands }) => commands.proposeConstraint(blueprint, n, text, remove, reason, who),
        }),
        remove_blueprint: tool({
          description: "Proposes removing a blueprint (one that describes nothing any more): it waits for the owner, and its versions stay in its history. Answers its number.",
          parameters: { type: "object", properties: { id: { type: "string", description: "The blueprint's id." }, reason: { type: "string", description: "Why, in one line." }, by }, required: ["id", "reason"] },
          execute: ({ id: name, reason, by: who }, { commands }) => commands.remove(name, reason, who),
        }),
        revise: tool({
          description: "A change's new whole text after the owner's comment: a proposal waits for them again (it may be revised before they get to it, too); a returned edit applies at once as the next version.",
          parameters: {
            type: "object",
            properties: { id, text: { type: "string" }, reason: { type: "string", description: "Why, in one line: what changed since." }, by, base: { type: "integer", description: "The version you wrote it against (default: the proposal's)." } },
            required: ["id", "text", "reason"],
          },
          execute: ({ id: n, text, reason, by: who, base }, { commands }) => commands.revise(n, text, reason, who, base),
        }),
        reply: tool({
          description: "Words on a change, for the owner (an answer to their comment); its text stays as it is, and a returned change is answered.",
          parameters: { type: "object", properties: { id, text: { type: "string" }, by }, required: ["id", "text"] },
          execute: ({ id: n, text, by: who }, { commands }) => commands.reply(n, text, who),
        }),
        withdraw: tool({
          description: "Takes back a proposal that waits (an edit is in effect: revise it or reply instead).",
          parameters: { type: "object", properties: { id, by }, required: ["id"] },
          annotations: { idempotentHint: true },
          execute: ({ id: n, by: who }, { commands }) => commands.withdraw(n, who),
        }),
        set_code: tool({
          description: "The code a blueprint describes, which the gardener reads on main: repositories on GitHub and paths in each. Replaces what was set; an empty list unbinds it.",
          parameters: {
            type: "object",
            properties: {
              id: { type: "string", description: "The blueprint's id (harvest)." },
              code: {
                type: "array",
                items: { type: "object", properties: { repo: { type: "string", description: "owner/name" }, paths: { type: "array", items: { type: "string" } } }, required: ["repo", "paths"] },
              },
            },
            required: ["id", "code"],
          },
          annotations: { idempotentHint: true },
          execute: ({ id: name, code }, { commands }) => commands.setCode(name, code),
        }),
        wait_for_events: waitForEvents(),
      },
      events: { proposed, decided },
      eventStore: file.events,
    },
  );
  return { state, commands, mcp };
});

/** Where the file's one host instance is in the handler: a request goes on to its path under it. */
const AT = "/file/this";

/**
 * The file's Statewire host as a fetch handler, built once per LiveWorker (`env` is its own, ready by its first
 * request): its MCP server for onMcp's request, and its state at /sw/stream and /sw/frames for the page. Who calls is
 * the person the platform verified, and a page's attach comes only from the shell's origins (appOSStatewireOptions).
 */
export function blueprintsHost(file: BlueprintsFile, env: unknown): (request: Request) => Promise<Response> {
  const handler = statewire({ hosts: { "/file": () => BlueprintsHost(file) }, ...appOSStatewireOptions(env) });
  return (request) => {
    const url = new URL(request.url);
    const sub = url.pathname.startsWith("/sw/") ? url.pathname.slice("/sw".length) : "/mcp";
    return handler(new Request(new URL(`${AT}${sub}${url.search}`, url), request));
  };
}
