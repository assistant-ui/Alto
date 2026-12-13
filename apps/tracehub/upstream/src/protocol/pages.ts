// A copy of assistant-ui/tracehub src/protocol/pages.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
import type { ContextConversation } from "./context.js";
import type { TraceUpload } from "./trace.js";

// What the Worker's `.json` pages answer and `tracehub show` reads.

export interface Uploader {
  id: string;
  login: string;
  name: string;
}

export interface TraceSession extends TraceUpload {
  name: string;
  id: string;
  uploader: Uploader;
  uploadedAt: string;
}

export interface TraceDocument {
  version: 1;
  owner: string;
  repo: string;
  traceId: string;
  updatedAt: string;
  sessions: TraceSession[];
  // Published CLIs read this field.
  context: [];
}

// The context conversations one user attached to a pull request.
export interface PullContext {
  uploader: Uploader;
  updatedAt: string;
  context: ContextConversation[];
}

export interface CommitIndex {
  sha: string;
  traceIds: string[];
}

export interface CommitTraces {
  version: 1;
  owner: string;
  repo: string;
  sha: string;
  traces: TraceDocument[];
}

export interface PullTraces {
  version: 1;
  owner: string;
  repo: string;
  number: number;
  title?: string;
  commits: CommitIndex[];
  context: PullContext[];
  traces: TraceDocument[];
}
