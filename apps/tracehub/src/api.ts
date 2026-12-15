// What the host's LiveWorker answers its page (backend/index.ts, /api/…).
import type { Agent } from "../upstream/src/protocol/sessionRef";

export interface RepoSummary {
  owner: string;
  repo: string;
  traces: number;
  /** When its newest traced commit was made. */
  latest: string;
  /** What its traces take of the file's storage, gzipped. */
  bytes: number;
  /** Whether the caller has write access to it on GitHub: only the file's owner is shown one they don't, to delete its traces. */
  readable: boolean;
}

export interface Person {
  id: string;
  name?: string;
  image?: string;
}

export interface HostSummary {
  /** The repositories the caller has write access to on GitHub; the file's owner sees every one. */
  repos: RepoSummary[];
  people: Person[];
  /** Whether the caller owns the file: its owner deletes any trace to make room (DELETE /api/repos/<owner>/<repo>/traces[/<id>]). */
  isOwner: boolean;
}

export interface TraceSummary {
  traceId: string;
  title?: string;
  committedAt: string;
  sessions: number;
  agents: Agent[];
  /** appOS ids of who uploaded its sessions. */
  uploaders: string[];
  /** The commits the CLI linked it to. */
  commits: string[];
}

/** A trace in a repository the file's owner can't read on GitHub: only what they need to delete it. */
export type HiddenTrace = Pick<TraceSummary, "traceId" | "uploaders" | "committedAt">;

/** GET /api/repos/<owner>/<repo>/traces: the full summaries where the caller can read the repository. */
export type TraceListItem = TraceSummary | HiddenTrace;
