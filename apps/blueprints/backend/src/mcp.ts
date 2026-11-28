// Blueprints' MCP server for agents, at the file's address + /mcp, on statewire's MCP host (statewire/mcp), as
// Harvest's is (apps/harvest/backend/src/mcp.ts):
//
//   claude mcp add --transport http blueprints https://appos.assistant-ui.workers.dev/<handle>/<folders>/<name>/mcp
//
// On nomOS's Mac the file is reached through nomOS: `claude mcp add blueprints -- nomos blueprints mcp`.
//
//   Tools   list_blueprints {}                          each blueprint (no text), and the proposals still open
//           read_blueprint { id, version? }              its text as acknowledged, its open proposals, its history
//           list_proposals { status?, blueprint? }      newest first
//           read_proposal { id }                        its text, its conversation, and its diff from the text there is
//                                                       now to what acknowledging it would make
//           propose { blueprint?, text, reason, by?, base? }   owner, editor: the whole new text and why, in one line
//           revise { id, text, reason, by?, base? }     owner, editor: a proposal's new text, pending again
//           reply { id, text, by? }                     owner, editor: words on a proposal, no new text
//           withdraw { id, by? }                        owner, editor
//           wait_for_events { names?, cursor? }         statewire's: waits for `proposed` or `decided`
//   Events  proposed   a proposal waits for the owner: new, or revised
//           decided    the owner acknowledged it, rejected it, or commented (it went back to its proposer)
//
// No tool decides: acknowledging, rejecting and commenting are the owner's, on the page (index.ts says who that is).
// Events live in memory; after the LiveWorker restarts, an older cursor answers `truncated` (list_proposals covers it).
//
// Hooks come from "react", which aui-build (this package's build) and the tests (vitest.config.ts) read as tap's
// react-shim, so a hook inside the resource below runs as tap's.
import { resource } from "@assistant-ui/tap";
import { useEffect } from "react";
import { statewireMcp, type AppOSAuth } from "appos-statewire/server";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { useMcpEvent, useMcpServer, waitForEvents } from "statewire/mcp";
import { tool } from "toolport";
import { Refusal, STATUSES, byOf, type Change, type Proposal, type Status, type Store } from "./store";

/** The file as the MCP server reads and writes it. Blueprints (index.ts) gives it. */
export interface BlueprintsFile {
  store: Store;
  /** Each change as it is recorded; returns the function that stops it. */
  onChange(listener: (change: Change) => void): () => void;
  /** A proposal with its notes, landing and diff, as GET /proposals/<id> answers it. */
  view(p: Proposal): unknown;
}

const callerOf = (ctx: StatewireHost.Ctx) => ctx.caller.auth as AppOSAuth;
const canWrite = (caller: AppOSAuth) => caller.roles.includes("owner") || caller.roles.includes("editor");

/** A store refusal as MCP's, with its code. */
function run<T>(f: () => T): T {
  try {
    return f();
  } catch (e) {
    if (e instanceof Refusal) throw new StatewireReject(e.message, { code: e.code });
    throw e;
  }
}

const CHANGE = {
  type: "object",
  properties: {
    seq: { type: "integer" },
    at: { type: "integer", description: "When (ms)." },
    kind: { type: "string", description: "proposed, revised, returned (the owner commented), acknowledged, rejected, withdrawn or replied." },
    blueprint: { type: "string" },
    proposal: { type: "integer" },
    data: { type: "object", description: "reason, by, status, revision, base; comment for returned or rejected; version for acknowledged." },
  },
  required: ["seq", "at", "kind", "blueprint", "proposal", "data"],
} as const;

const BlueprintsHost = resource((file: BlueprintsFile) => {
  const [state] = useStatewireState(() => ({}));
  const proposed = useMcpEvent({ description: "A proposal waits for the owner: a new one, or one its proposer revised.", payload: CHANGE });
  const decided = useMcpEvent({ description: "The owner decided on a proposal: acknowledged (it is the blueprint's next version), rejected, or returned with a comment for its proposer.", payload: CHANGE });
  const { emit: emitProposed } = proposed;
  const { emit: emitDecided } = decided;
  useEffect(
    () =>
      file.onChange((c) => {
        if (c.kind === "proposed" || c.kind === "revised") emitProposed(c);
        else if (c.kind === "acknowledged" || c.kind === "rejected" || c.kind === "returned") emitDecided(c);
      }),
    [file, emitProposed, emitDecided],
  );

  const commands = useStatewireCommands({
    propose(blueprint: string | undefined, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors propose here.", { code: "forbidden" });
      return run(() => ({ proposal: file.store.propose({ blueprint, text, reason, base, by: byOf(by, "an agent"), via: "mcp" }).id }));
    },
    revise(id: number, text: string, reason: string, by?: string, base?: number) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors revise here.", { code: "forbidden" });
      return run(() => {
        const p = file.store.revise(id, { text, reason, base, by: byOf(by, "an agent") });
        return { proposal: p.id, revision: p.revision, status: p.status };
      });
    },
    reply(id: number, text: string, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors reply here.", { code: "forbidden" });
      return run(() => ({ note: file.store.reply(id, { text, by: byOf(by, "an agent") }).id }));
    },
    withdraw(id: number, by?: string) {
      if (!canWrite(callerOf(this))) throw new StatewireReject("Only the file's owner and editors withdraw here.", { code: "forbidden" });
      return run(() => ({ proposal: file.store.withdraw(id, byOf(by, "an agent")).id, status: "withdrawn" }));
    },
  });

  const id = { type: "integer", description: "The proposal's number." } as const;
  const by = { type: "string", description: "Who you are, in a word or two (gardener, nom): the owner reads it next to the change." } as const;
  const mcp = useMcpServer(
    { state, commands },
    {
      name: "blueprints",
      instructions:
        "Blueprints: the owner's specs of their software, one Markdown text per system, written as how it is now. A blueprint keeps goals, shape and the decisions the owner cares about, in short plain sentences and Label: value facts; details stay in the code. Every change is a proposal the owner acknowledges, rejects or comments on; none of these tools decides. read_blueprint, then propose the whole new text with a one-line reason (rewrite it in place: never append a log, and prefer cutting to adding). A comment sends a proposal back to you: read_proposal, then revise it or withdraw it. wait_for_events waits for proposed and decided.",
      tools: {
        list_blueprints: tool({
          description: "Every blueprint (its id, title, version, the code it describes, how many proposals wait) and the proposals still open.",
          parameters: { type: "object", properties: {} },
          annotations: { readOnlyHint: true },
          execute: () => ({ blueprints: file.store.list(), open: file.store.proposals({ status: "open" }).map(({ text: _t, ...p }) => p) }),
        }),
        read_blueprint: tool({
          description: "A blueprint's text as the owner acknowledged it (or an older version), its open proposals and its history.",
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
              return { id: name, title: bp.title, version: v, current: bp.version, text, sources: bp.sources, importance: bp.importance, open, history: file.store.history(name) };
            }),
        }),
        list_proposals: tool({
          description: "Proposals, newest first: open ones (pending: waiting for the owner; returned: back with the owner's comment) unless a status is named.",
          parameters: { type: "object", properties: { status: { type: "string", enum: ["open", "all", ...STATUSES] }, blueprint: { type: "string" } } },
          annotations: { readOnlyHint: true },
          execute: ({ status, blueprint }) => ({ proposals: file.store.proposals({ status: (status ?? "open") as Status, blueprint }).map(({ text: _t, ...p }) => p) }),
        }),
        read_proposal: tool({
          description: "One proposal: its whole text, its conversation (the owner's comments, your replies), and its diff from the text there is now to what acknowledging it would make.",
          parameters: { type: "object", properties: { id }, required: ["id"] },
          annotations: { readOnlyHint: true },
          execute: ({ id: n }) => {
            const p = file.store.proposal(n);
            if (!p) throw new Error("No such proposal.");
            return file.view(p) as Record<string, unknown>;
          },
        }),
        propose: tool({
          description: "Proposes a blueprint's whole new text (or a new blueprint's, starting with its # title) and why, in one line. It waits for the owner. Answers the proposal's number.",
          parameters: {
            type: "object",
            properties: {
              blueprint: { type: "string", description: "The blueprint's id; for a new one, its id (from its title if left out)." },
              text: { type: "string", description: "The whole Markdown text, as how it is now: short, plain sentences." },
              reason: { type: "string", description: "Why, in one line." },
              by,
              base: { type: "integer", description: "The version you wrote it against (default: the one there is now; 0 for a new blueprint)." },
            },
            required: ["text", "reason"],
          },
          execute: ({ blueprint, text, reason, by: who, base }, { commands }) => commands.propose(blueprint, text, reason, who, base),
        }),
        revise: tool({
          description: "A proposal's new whole text, after the owner's comment (or before they got to it): it waits for them again.",
          parameters: {
            type: "object",
            properties: { id, text: { type: "string" }, reason: { type: "string", description: "Why, in one line: what changed since." }, by, base: { type: "integer", description: "The version you wrote it against (default: the proposal's)." } },
            required: ["id", "text", "reason"],
          },
          execute: ({ id: n, text, reason, by: who, base }, { commands }) => commands.revise(n, text, reason, who, base),
        }),
        reply: tool({
          description: "Words on a proposal, for the owner (an answer to their comment); its text stays as it is.",
          parameters: { type: "object", properties: { id, text: { type: "string" }, by }, required: ["id", "text"] },
          execute: ({ id: n, text, by: who }, { commands }) => commands.reply(n, text, who),
        }),
        withdraw: tool({
          description: "Takes back an open proposal.",
          parameters: { type: "object", properties: { id, by }, required: ["id"] },
          annotations: { idempotentHint: true },
          execute: ({ id: n, by: who }, { commands }) => commands.withdraw(n, who),
        }),
        wait_for_events: waitForEvents(),
      },
      events: { proposed, decided },
    },
  );
  return { state, commands, mcp };
});

/** The file's MCP server as a fetch handler, for onMcp's request. `env` is the LiveWorker's. */
export const blueprintsMcp = (file: BlueprintsFile, env: unknown): ((request: Request) => Promise<Response>) => statewireMcp(() => BlueprintsHost(file), env);
