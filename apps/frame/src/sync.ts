// A shared file's sync, as plain functions: what the page keeps between its Editor, which knows nothing of the wire,
// and the file's Statewire host (backend/src/host.ts). shared-file.tsx wires them to useStatewire.
import { MOVING } from "alto-ui/move-in";
import type { Statewire } from "statewire";
import type { Commands, Presence, State } from "../backend/src/host";
import { apply, emptyDoc, transact, treeError, type Vec } from "./model";

/**
 * Statewire's optimistic reducer: the file's nodes as the server has them, with each of this page's batches it hasn't
 * answered yet run on top, in order, through the same transact() the server runs. Statewire runs it again on every new
 * server state, and drops a batch once the server applied or refused it, so a refused one simply goes. Not what a move
 * sends (`sent`, alto-ui/move-in MOVING): that is in the design once the file says so.
 */
export function optimistic(draft: State, command: Statewire.Command<Commands>, sent: { localMeta: unknown }) {
  if (sent.localMeta === MOVING) return;
  if (command.method !== "apply") return;
  // A batch that breaks the tree is one the server refuses: it never shows, and transact() never walks a cycle.
  if (treeError(apply({ ...emptyDoc(), nodes: draft.nodes }, command.params[0]).doc.nodes)) return;
  const after = transact({ ...emptyDoc(), nodes: draft.nodes }, command.params[0]).doc.nodes;
  for (const id of Object.keys(draft.nodes)) if (!after[id]) delete draft.nodes[id];
  for (const [id, node] of Object.entries(after)) if (draft.nodes[id] !== node) draft.nodes[id] = node;
}

/** How long a person shows with no news from them. Their page says it's still there every HEARTBEAT_MS. */
export const STALE_MS = 30_000;
export const HEARTBEAT_MS = 10_000;
/** The least time between two presence sends: 20 a second at most. */
export const PRESENCE_MS = 50;

/**
 * When this page saw each person's entry last change, by user id: its `at`, and this page's clock then. The server
 * stamps `at` with its own clock, which needn't agree with this device's.
 */
export type Seen = ReadonlyMap<string, { at: number; seenAt: number }>;

export function track(seen: Seen, presence: Readonly<Record<string, Presence>>, now: number): Seen {
  return new Map(Object.entries(presence).map(([user, p]) => [user, seen.get(user)?.at === p.at ? seen.get(user)! : { at: p.at, seenAt: now }]));
}

export interface Peer {
  user: string;
  cursor: Vec | null;
  selection: string[];
  color: string;
}

/** The other people on the file to draw: everyone but `me` whose entry changed in the last STALE_MS. */
export function peers(presence: Readonly<Record<string, Presence>>, seen: Seen, me: string | undefined, now: number): Peer[] {
  return Object.entries(presence)
    .filter(([user]) => user !== me && now - (seen.get(user)?.seenAt ?? -Infinity) < STALE_MS)
    .map(([user, p]) => ({ user, cursor: p.cursor, selection: p.selection, color: colorOf(user) }));
}

/** Each one carries the cursor's 11px white label at 4.5:1 or more. */
const COLORS = ["#ce2c31", "#cc4e00", "#18794e", "#0d74ce", "#6550b9", "#c2298a", "#107d98", "#a35829"];

/** A person's color, the same on every page and every visit. */
function colorOf(user: string): string {
  let hash = 0;
  for (let i = 0; i < user.length; i++) hash = (hash * 31 + user.charCodeAt(i)) | 0;
  return COLORS[Math.abs(hash) % COLORS.length]!;
}

/**
 * Sends only the newest value, one at a time and at most one every `ms`: a value that comes while one is on its way or
 * too soon after waits, and a newer one replaces it.
 */
export function newest<T>(send: (value: T) => Promise<unknown>, ms: number): (value: T) => void {
  let waiting: { value: T } | undefined;
  let busy = false;
  const next = () => {
    if (busy || !waiting) return;
    const { value } = waiting;
    waiting = undefined;
    busy = true;
    const done = () =>
      void setTimeout(() => {
        busy = false;
        next();
      }, ms);
    send(value).then(done, done);
  };
  return (value) => {
    waiting = { value };
    next();
  };
}
