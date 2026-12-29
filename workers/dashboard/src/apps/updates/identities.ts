import { copyOf } from "../../../app-moves";
import { movedFromOf, type InstalledApp } from "../records/model";
import { canMoveFrom, movedToFromDidDocument, parseDid, readDidDocument, type MoveOp } from "../../../../../packages/app-bundle/src/swbn/identity";

/** An app's move, as the host says it stands (workers/cloud/identity/did/did-moves.ts DidMove). */
export interface DidMove {
  from: string;
  to: string;
  state: "pending" | "committed" | "cancelled";
  proof?: string;
  /** A did:key's move: the op its key signed. */
  op?: MoveOp;
  since: number;
  checkedAt: number;
  /** Pending: when it commits if both documents keep pointing. Committed or cancelled: when it did. */
  at: number;
  why?: string;
}

const MOVES_URL = "/api/cloud/did-moves";

/** The committed moves, by old DID. */
export async function committedMoves(): Promise<Map<string, DidMove>> {
  const res = await fetch(MOVES_URL, { credentials: "omit" });
  if (!res.ok) throw new Error(`The host answered ${res.status}.`);
  const { moves } = (await res.json()) as { moves?: DidMove[] };
  return new Map((Array.isArray(moves) ? moves : []).filter((m) => m?.state === "committed").map((m) => [m.from, m]));
}

/**
 * Where `did`'s move stands, for App info. Its document is read here, in the browser; only one that says AltoMovedTo
 * is asked of the host (which reads both documents again first), so the host learns nothing of apps that aren't moving.
 * Otherwise a committed move from the public list, which is all a did:key's says here: it has no document to ask by.
 * Undefined: no move, or nobody can say now.
 */
export async function moveStatus(did: string): Promise<DidMove | undefined> {
  if (!canMoveFrom(did)) return undefined;
  if (parseDid(did)?.method === "key") return (await committedMoves().catch(() => undefined))?.get(did);
  const doc = await readDidDocument(did);
  if (doc.doc === undefined || !movedToFromDidDocument(doc.doc, did)) return (await committedMoves().catch(() => undefined))?.get(did);
  const res = await fetch(`${MOVES_URL}?from=${encodeURIComponent(did)}`, { credentials: "omit" }).catch(() => undefined);
  if (!res?.ok) return undefined;
  const move = ((await res.json()) as { move?: DidMove | { state: "none" } | null }).move;
  return move && move.state !== "none" ? move : undefined;
}

/** The DID `did` moved to, over all its committed moves; itself when it didn't. */
export function newestDid(did: string, moves: ReadonlyMap<string, DidMove> | undefined): string {
  let at = did;
  for (let i = 0; i < 16 && moves?.has(at); i++) at = moves.get(at)!.to;
  return at;
}

/**
 * The one lookup of an app by a DID it has, had or gets: the one among `apps` that runs as `did`; one of Alto's own on
 * its other DID (copyOf), before any list says so, as that has a move only minutes after it commits, or can't be read;
 * one that ran as it before it followed a move (movedFrom); and with the committed `moves`, one that hasn't followed
 * yet. Whoever keeps a DID somewhere (the account's roles, a draft, a link) finds its app with this, since every device
 * follows a move in its own time.
 */
export function appNamed<T extends Pick<InstalledApp, "bundleId" | "movedFrom" | "formerOrigins">>(apps: readonly T[], did: string, moves?: ReadonlyMap<string, DidMove>): T | undefined {
  const here = copyOf(apps, did) ?? apps.find((a) => movedFromOf(a).includes(did));
  if (here || !moves) return here;
  const at = newestDid(did, moves);
  return apps.find((a) => a.bundleId === at) ?? apps.find((a) => newestDid(a.bundleId, moves) === at);
}
