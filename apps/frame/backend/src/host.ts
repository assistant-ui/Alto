// Frame's Statewire host: one design, shared by everyone on the file, for the page and its MCP server for agents, all
// one instance, served by @alto-os/sdk/statewire's statewireFile (frameHost). The nodes live in the file's SQLite, a row each
// (Store); the state is what the page draws, read from there when the host is built and kept in step by each command.
//
//   State     { nodes: { [id]: SceneNode }, presence: { [user]: { cursor, selection, at, moved } }, here: [{ id, user, write }] }
//   Context   { tab, cursor, selection, moved }  anyone on the file: where they point and what they selected. Where they
//             haven't moved since (moved, a time) it only says they are still there. Not a command: one marks a blank draft as used
//   Commands  apply(ops)                    owner, editor: one batch of the model's ops, run as the page runs it
//             presence({ cursor, selection, beat? })   the same from a page of an older build; answers who they
//                                               are and whether they may change the design
//   Tools     below: each says itself what it does and takes
//
// The document model is shared with the page (apps/frame/shared/model): apply() runs a batch through
// the same transact() as the page's commit, so the group fits and auto layout it derives match what the sender drew,
// and checks it with the same schema and tree rules a saved file gets. A batch that fails any check is refused whole,
// with nothing written.
import { resource } from "@assistant-ui/tap";
import { canWrite, statewireFile, type AltoClaims, type Sql as FileSql } from "@alto-os/sdk/statewire";
import { apply, RULE } from "../../shared/model/apply";
import { emptyDoc } from "../../shared/model/nodes";
import { leftOut, parseNode, parseOps, treeError } from "../../shared/model/serialize";
import { withTextBoxes } from "../../shared/model/text";
import { transact } from "../../shared/model/transact";
import type { Op, SceneNode, Vec } from "../../shared/model/types";
import { useState } from "react";
import { StatewireReject, useStatewireCommands, useStatewireState, type StatewireHost } from "statewire/host";
import { tool, useMcpServer } from "statewire/mcp";
import { byRule, notDone } from "alto-ui/as-seen";
import { fromTable } from "alto-ui/from-table";
import { Here, type OpenIn } from "alto-ui/here-host";
import { agentChange, missingAfter, revision, revOf, revsAfter, type Named, shownOf, unreadLayers, withHidden } from "./revs";
import type { Atomic } from "../../../shared/statewire-app";
import { wholeCommands } from "../../../shared/whole-commands";

export type Presence = { cursor: Vec | null; selection: string[]; at: number; moved?: number };
export type State = {
  nodes: Record<string, SceneNode>;
  presence: Record<string, Presence>;
  /** The pages it is open in: whose each is, which tells the page. */
  here: OpenIn[];
};
export type Commands = {
  /** Answers how many nodes changed, which layers kept newer changes and which words need recovering. */
  apply(ops: Op[]): { changed: number; kept?: string[]; gone?: string[]; unsaved?: string[] };
  /**
   * Answers the caller's user id, so the page can tell its own entry from the others, and whether they may apply. With
   * `beat` (nothing changed since the page last sent) it only keeps the entry: the person's other window, where they
   * last did something, keeps its cursor and selection.
   */
  presence(p: { cursor: Vec | null; selection: string[]; beat?: boolean }): { user: string; writer: boolean };
};

/**
 * The most ops in one batch and the most nodes a file keeps: the page holds every node, and the cloud takes at most
 * 1 MB in a request.
 */
const MAX_OPS = 2000;
const MAX_NODES = 10_000;
const REV_LIFETIME = 24 * 60 * 60 * 1000;
const MAX_REVS = 4096;
/** About the most bytes of nodes one read answers: a design holds up to MAX_NODES, each with any amount of text. */
const PAGE_BYTES = 256 * 1024;
/**
 * The most a file's nodes take, in characters of their JSON rows: the LiveWorker parses every row when it starts, and a
 * Durable Object has 128 MB. A design of MAX_NODES plain layers is about 4 MB.
 */
const MAX_SIZE = 10 * 2 ** 20;
/** The most ids one person's selection shows to the others. */
const MAX_SELECTION = 1000;
/** A presence entry nobody refreshed for this long goes at the next presence command (the page hides it sooner). */
const PRESENCE_TTL_MS = 60_000;

/**
 * Past this many changed nodes, a batch replaces the state's nodes in one op. Statewire's host copies the whole map for
 * each op, so per-node writes cost the file's size times the batch's (2000 new nodes on a file of 8000 took 4 s, against
 * 0.26 s replaced), while a small change replaced would send the whole design to everyone.
 */
const REPLACE_AT = 100;

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** A node's row length (0 for none), as MAX_SIZE counts it. */
const sizeOf = (node: SceneNode | null | undefined) => (node ? JSON.stringify(node).length : 0);

/** The file's nodes, a JSON row each in its SQLite, with a plain copy in memory that every batch starts from. */
export class Store {
  readonly #sql: Sql;
  /** What agents read: `seen` is how many changes the file had had by then (`#changes`), as far as the one who has the rev knows them. */
  readonly #reads = new Map<string, { marks: string; at: number; seen: number }>();
  #changes = 0;
  /** When a group's fit last gave what is in it other numbers, by `#changes`. */
  readonly #fitted = new Map<string, number>();
  readonly #nodes: Record<string, SceneNode>;
  /** Every row's length together, as MAX_SIZE counts it. */
  #size: number;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS nodes (id TEXT PRIMARY KEY, json TEXT NOT NULL)`);
    sql(`DROP TABLE IF EXISTS layer_reads`);
    const rows = sql(`SELECT id, json FROM nodes`).map((r) => [String(r.id), String(r.json)] as const);
    this.#size = rows.reduce((n, [, json]) => n + json.length, 0);
    this.#nodes = Object.fromEntries(rows.map(([id, json]) => [id, JSON.parse(json) as SceneNode]));
    // Until Dec 31, 2026 a batch refused for want of room could keep layers of a group it didn't: every later change was
    // refused for them. They stand on their own.
    this.write(Object.fromEntries(Object.entries(this.#nodes).flatMap(([id, node]) => (node.parentId === null || this.#nodes[node.parentId] ? [] : [[id, { ...node, parentId: null }]]))));
  }

  all(): Readonly<Record<string, SceneNode>> {
    return this.#nodes;
  }

  get size(): number {
    return this.#size;
  }

  /** Recent reads, the last one last: one handed out just now is the last to go. `seen`: who gets a layer's new rev with an answer knows the others only as they knew them before. */
  remember(ids: string[], seen?: ReadonlyMap<string, number>) {
    const at = Date.now();
    for (const [key, read] of this.#reads) {
      if (read.at > at - REV_LIFETIME) break;
      this.#reads.delete(key);
    }
    for (const id of ids) {
      const node = this.#nodes[id];
      if (!node) continue;
      const { rev, marks } = revision(node, this.#nodes);
      const key = id + rev;
      this.#reads.delete(key);
      if (this.#reads.size >= MAX_REVS) this.#reads.delete(this.#reads.keys().next().value!);
      this.#reads.set(key, { marks, at, seen: seen ? (seen.get(id) ?? 0) : this.#changes });
    }
  }

  /** Check the read against the file, but carry the agent's own writes forward within the batch. */
  changes(ops: Named[], seen = new Map<string, number>()): Named[] {
    const again = (id: string, why: string) => new StatewireReject(`Nothing was done. Read layer ${id} again first: ${why}`, { code: "stale" });
    const current = { ...this.#nodes };
    const since = Date.now() - REV_LIFETIME;
    return ops.map((op) => {
      const id = op.type === "create" ? op.node.id : op.id;
      const before = fromTable(this.#nodes, id);
      const node = fromTable(current, id);
      let change = op;
      const read = typeof op.rev === "string" && byRule(RULE, op.rev) ? this.#reads.get(id + op.rev) : undefined;
      if (read) seen.set(id, Math.min(read.seen, seen.get(id) ?? read.seen));
      // A current revision works even after a restart. Its ops already say exactly what to do.
      if (op.rev !== undefined && (!before || op.rev !== revOf(before, this.#nodes))) {
        if (!read || read.at <= since) throw again(id, "its revision is unknown or expired.");
        const mine = agentChange(this.#nodes, op, read.marks, node);
        if ("fitted" in mine) throw again(id, `the group it is in was fitted to its layers since you read it${node?.type === "group" ? ", or it was itself" : ""}, so x and y are other numbers now. The same batch goes through once they are from a new read.`);
        change = mine;
      }
      // The numbers it is given in another group are of that group as it was read.
      const into = change.type === "create" ? change.node.parentId : change.type === "set" ? change.props.parentId : undefined;
      if (read && into && into !== node?.parentId && (this.#fitted.get(into) ?? 0) > read.seen) throw again(into, `it was fitted to its layers since you read it, so what goes into it has other x and y now. The same batch goes through once they are from a new read.`);
      if (change.type === "delete") delete current[id];
      else if (change.type === "create") current[id] = change.node;
      else if (node) current[id] = { ...node, ...change.props };
      return change;
    });
  }

  /** Writes each changed node, or deletes it where it is null: the rows first, as one of them may be refused. */
  write(changed: Readonly<Record<string, SceneNode | null>>) {
    this.#changes++;
    for (const [id, node] of Object.entries(changed)) {
      if (node) this.#sql(`INSERT INTO nodes (id, json) VALUES (?, ?) ON CONFLICT (id) DO UPDATE SET json = excluded.json`, id, JSON.stringify(node));
      else this.#sql(`DELETE FROM nodes WHERE id = ?`, id);
    }
    for (const [id, node] of Object.entries(changed)) {
      const was = this.#nodes[id];
      const origin = (one: SceneNode | null | undefined) => (one?.type === "group" ? JSON.stringify(one.fit?.origin ?? { x: 0, y: 0 }) : undefined);
      if (was && origin(was) !== origin(node)) this.#fitted.set(id, this.#changes);
      this.#size += sizeOf(node) - sizeOf(was);
      if (node) this.#nodes[id] = node;
      else delete this.#nodes[id];
    }
  }
}

const invalid = (message: string) => new StatewireReject(message, { code: "invalid" });

/** Whether a batch is looked at at all: asked before anything is worked out for it, by the command and by the tool. */
function admit(may: boolean, ops: unknown) {
  if (!may) throw new StatewireReject("Only the file's owner and editors change the design.", { code: "forbidden" });
  if (Array.isArray(ops) && ops.length > MAX_OPS) throw new StatewireReject(`It's too big: a change is at most ${MAX_OPS} ops. Change fewer layers at a time.`, { code: "too-many" });
}

/** The file must keep the exact coordinates the page will mark for its next change. */
function sameNode(a: SceneNode | undefined, b: SceneNode | undefined): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

/**
 * Runs `ops` on `nodes` as the page's commit does and checks what it leaves: answers each node that changed, or null
 * for one that went, and what the batch found otherwise than its sender did, or throws the reject.
 */
function checkedBatch(nodes: Readonly<Record<string, SceneNode>>, size: number, ops: unknown): { changed: Record<string, SceneNode | null>; kept: string[]; gone: string[]; unsaved: string[] } {
  const parsed = parseOps(ops);
  // The detail stays in the message: an agent's apply (the MCP tool) needs it to fix its ops.
  if (!parsed.ok) throw invalid(`It isn't a valid change (${parsed.error}).`);
  // The tree is checked before transact() too: its group fits and auto layout walk parents and children, which a
  // node put inside itself would never let end.
  const { doc, kept, gone, unsaved } = apply({ ...emptyDoc(), nodes }, parsed.value);
  const raw = treeError(doc.nodes);
  if (raw) throw invalid(`It would break the layer tree (${raw}).`);
  const after = transact({ ...emptyDoc(), nodes }, parsed.value).doc.nodes;
  const changed: Record<string, SceneNode | null> = {};
  let sizeAfter = size;
  for (const id of new Set([...Object.keys(nodes), ...Object.keys(after)])) {
    const node = after[id];
    if (sameNode(node, nodes[id])) continue;
    sizeAfter += sizeOf(node) - sizeOf(nodes[id]);
    if (!node) {
      changed[id] = null;
      continue;
    }
    const checked = parseNode(node);
    if (!checked.ok) throw invalid(`It isn't a valid change (node ${id}: ${checked.error}).`);
    changed[id] = node;
  }
  if (Object.keys(after).length > MAX_NODES) throw new StatewireReject(`A design holds at most ${MAX_NODES} layers. Delete some first.`, { code: "full" });
  // A batch that shrinks a file already past the cap still goes, so it can be cut back down.
  if (sizeAfter > MAX_SIZE && sizeAfter > size) throw new StatewireReject("This design is full. Delete some layers first.", { code: "full" });
  const broken = treeError(after);
  if (broken) throw invalid(`It would break the layer tree (${broken}).`);
  return { changed, kept, gone, unsaved };
}

const isPoint = (v: unknown): v is Vec => typeof v === "object" && v !== null && Number.isFinite((v as Vec).x) && Number.isFinite((v as Vec).y);

/** The file as the host reads and writes it. Frame gives it. */
interface FrameFile {
  nodes: Store;
  atomic: Atomic;
}

const FrameHost = resource((file: FrameFile) => {
  const { nodes } = file;
  const [state, ctl] = useStatewireState<State>(() => ({ nodes: { ...nodes.all() }, presence: {}, here: [] }));
  const [here] = useState(() => new Here<{ moved: number }>((pages) => void (state.here = pages), ["moved"]));

  /** False for what is no presence. */
  const point = (user: string, p: { cursor?: unknown; selection?: unknown }, beat?: boolean, moved?: number) => {
    const { cursor, selection } = p ?? {};
    if (!(cursor === null || isPoint(cursor)) || !Array.isArray(selection) || selection.length > MAX_SELECTION || !selection.every((id) => typeof id === "string" && id.length <= 200)) return false;
    const now = Date.now();
    for (const [id, entry] of Object.entries(state.presence)) if (now - entry.at > PRESENCE_TTL_MS) delete state.presence[id];
    const kept = state.presence[user];
    state.presence[user] = beat && kept ? { ...kept, at: now } : { cursor: cursor && { x: cursor.x, y: cursor.y }, selection: [...selection], at: now, ...(moved && { moved }) };
    return true;
  };

  const commands = useStatewireCommands(wholeCommands(file, ctl, {
    apply(ops: Op[]) {
      admit(canWrite(this), ops);
      const { changed, kept, gone, unsaved } = checkedBatch(nodes.all(), nodes.size, ops);
      nodes.write(changed);
      if (Object.keys(changed).length > REPLACE_AT) state.nodes = { ...nodes.all() };
      else {
        for (const [id, node] of Object.entries(changed)) {
          if (node) state.nodes[id] = node;
          else delete state.nodes[id];
        }
      }
      return { changed: Object.keys(changed).length, ...(kept.length && { kept }), ...(gone.length && { gone }), ...(unsaved.length && { unsaved }) };
    },
    presence(p: { cursor: Vec | null; selection: string[]; beat?: boolean }) {
      const user = this.caller.auth!;
      if (!point(user, p, p?.beat)) throw invalid("Send a cursor (or null) and the selected ids.");
      return { user, writer: canWrite(this) };
    },
  }));

  const mcp = useMcpServer({
    name: "frame",
    instructions: `A design on an infinite canvas: nodes (frame, rect, ellipse, line, path, text, group) in a tree by parentId, siblings ordered by index, a fractional-indexing key (a0, a1, ...; later draws on top). read gives the nodes by id, a page at a time; apply runs one batch of ops (create a whole node, set some props of one, delete one; delete a node's children in the same batch), checked whole. People draw here too: pass the rev from read on each edit or delete so edits to different fields can be combined. A batch that fails any check changes nothing. A new node's id is 16 characters of 0-9 and a-z. At most ${MAX_OPS} ops a batch and ${MAX_NODES} nodes a design.`,
    tools: {
      read: tool({
        description: "The design's nodes by id, in id order: each one's type, parentId, index, name, x, y, width, height, rotation, opacity, visible, locked, and its type's own props (fills, strokes, cornerRadius, layout, points, content), and its rev, which apply asks for: it covers the whole node. A page holds about 256 KB; pass next as from for the rest.",
        parameters: { type: "object", properties: { from: { type: "string" } } },
        annotations: { readOnlyHint: true },
        execute: ({ from }) => {
          // By id, so a page's cursor still holds when nodes come and go between pages.
          const all = nodes.all();
          const page: Record<string, ReturnType<typeof shownOf> & { rev: string }> = {};
          let bytes = 0;
          let next: string | undefined;
          for (const id of Object.keys(all).sort()) {
            if (from !== undefined && id < from) continue;
            const node = { ...shownOf(all[id]!), rev: revOf(all[id]!, all) };
            bytes += JSON.stringify(node).length;
            if (bytes > PAGE_BYTES && Object.keys(page).length) {
              next = id;
              break;
            }
            page[id] = node;
          }
          nodes.remember(Object.keys(page));
          return { nodes: page, ...(next && { next }) };
        },
      }),
      apply: tool({
        description: `Runs one batch of ops on the design: { type: "create", node }, { type: "set", id, props }, { type: "delete", id, rev }. rev is the one read or apply answered for the node. Every delete needs it, and a frame or group goes only with all that is in it, each by its own; so do a set that gives a text other content or a path other points, and a create under an id that is there. Pass rev on edits too. Only fields changed from that read are written, even for a whole node. Conflicting edits or a new child in a frame being deleted refuse the whole batch, and so does a place, an index or a parent from before a group was fitted to its layers, as x and y are other numbers then. A new node inside a group has no rev to tell that by: take its x and y from a read since the group last changed. Read again if a revision expired or a merge returned no rev. A create with a rev is refused where somebody has deleted that node since. An auto layout frame places what is in it, and a group fits its layers and goes with the last of them: a place or size set against that does nothing. A text is drawn as its lines are, never wrapped: a set that gives it other content or another fontSize and no width or height makes its box about big enough. Answers how many nodes changed, in missing the ids it set or made that aren't in the design after it, and by id the new revs of those it made or named with their rev, up to 200.`,
        parameters: { type: "object", properties: { ops: { type: "array", items: { type: "object", additionalProperties: true } } }, required: ["ops"], additionalProperties: false },
        annotations: { destructiveHint: true },
        execute: async ({ ops }, { caller }) => {
          admit(canWrite((caller.claims as AltoClaims).roles), ops);
          // What is no batch is the command's to say.
          const parsed = parseOps(ops);
          const sent = ops as (Op & { rev?: unknown })[];
          const named = parsed.ok ? parsed.value.map((op, i) => {
            const raw = sent[i]!;
            const rev = raw.rev !== undefined ? raw.rev : (raw.type === "create" && "rev" in raw.node ? raw.node.rev : undefined);
            return { ...op, rev };
          }) : [];
          const before = { ...nodes.all() };
          const seen = new Map<string, number>();
          const changes = nodes.changes(named, seen);
          if (parsed.ok) {
            const unread = unreadLayers(before, changes);
            if (unread.size) {
              // Only the first few refusals show a revision.
              nodes.remember([...unread.keys()].slice(0, 200), seen);
              throw new StatewireReject(notDone(...unread.values()), { code: "stale" });
            }
            // parseOps leaves out what an op, a new node's type, a fill, a stroke or a point doesn't have, and the agent would believe it done.
            // A rev is no part of either: it is on the op, or on a new node as read gave it.
            for (const [i, op] of parsed.value.entries()) {
              const node = op.type === "create" ? op.node : undefined;
              const key = leftOut(sent[i], { ...named[i], ...(node && { node: { ...node, rev: "" } }) });
              if (key) throw invalid(`It isn't a valid change (node ${op.type === "create" ? op.node.id : op.id}: ${key}: not a property of a ${node && key.startsWith("node.") ? node.type : op.type}).`);
            }
          }
          const done = commands.as(caller).apply(parsed.ok ? withTextBoxes(before, changes).map((op) => withHidden(before, op)) : sent);
          // Before anything is waited for: another call may change them.
          const revs = revsAfter(before, nodes.all(), named);
          nodes.remember(Object.keys(revs), seen);
          const missing = missingAfter(nodes.all(), named);
          return { ...(await done), ...(missing.length && { missing }), ...(Object.keys(revs).length && { revs }) };
        },
      }),
    },
  });
  return {
    state, commands, mcp,
    contextChanged: (_protocol: string, said: Readonly<Record<string, unknown>>, attach: StatewireHost.Attach) => {
      const moved = said.moved as number;
      if (!Number.isFinite(moved)) return;
      const user = attach.caller.auth!;
      here.came(said, attach, canWrite((attach.caller.claims as AltoClaims).roles), (was) => {
        // A page says its last again whenever it attaches: this person may have moved in another window since.
        point(user, said, was ? was.moved === moved : moved <= (state.presence[user]?.moved ?? 0), moved);
        return { moved };
      });
    },
    detached: (attach: StatewireHost.Attach) => here.left(attach),
  };
});

/**
 * The file's Statewire host as one fetch handler (@alto-os/sdk/statewire's statewireFile): its state for the page at /sw, and
 * its MCP server for onMcp's request. Built once per LiveWorker, on its first request; `env` is the LiveWorker's.
 */
export const frameHost = (file: FrameFile, env: unknown, sql: FileSql): ((request: Request) => Promise<Response>) => statewireFile(() => FrameHost(file), env, sql);
