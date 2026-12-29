// A copy of assistant-ui/tracehub tracehub/src/storage/traces.ts at e5ddbad8f94445b78a6d579c72264dc815c64c68: change it there, then pnpm tracehub:sync.
import { readJson, listKeys } from "./bucket.js";
import type { Agent } from "../../../src/protocol/session-ref.js";
import {
  withSystemMessages,
  type Message,
  type TraceUpload,
  type Turn,
} from "../../../src/protocol/trace.js";
import { redactValue } from "../../../src/redact/redact.js";
import type { TraceDocument, Uploader } from "../../../src/protocol/pages.js";
import type { Bucket } from "./bucket.js";
import { traceKey, tracePrefix, type RepoScope } from "./keys.js";

// Says of each line whether it is sensitive.
export type SensitivityCheck = (lines: string[]) => Promise<boolean[]>;

// A session's trace at one commit, as the bucket keeps it.
export interface StoredTrace extends TraceUpload {
  traceId: string;
  name: string;
  id: string;
  uploader: Uploader;
  uploadedAt: string;
}

type RetractedTrace = Pick<
  StoredTrace,
  "name" | "id" | "agent" | "committedAt" | "uploader"
> & {
  retractedAt: string;
};

type TraceRecord = StoredTrace | RetractedTrace;

export class OwnershipError extends Error {
  constructor() {
    super("Only who uploaded this trace may replace it");
  }
}

export class RetractionError extends Error {
  constructor() {
    super(
      "This trace was retracted during the upload; the session was not stored.",
    );
  }
}

function messagesOf(turns: Turn[]): Message[] {
  return turns.flatMap((turn) => [
    ...turn.messages,
    ...turn.runs.flatMap((run) => messagesOf(run.turns)),
  ]);
}

// Empties the messages the sensitivity check flags; returns how many.
export async function withholdSensitive(
  messages: { text: string; withheld?: true }[],
  check: SensitivityCheck | undefined,
): Promise<number> {
  if (!check || !messages.length) return 0;
  const sensitive = await check(messages.map((m) => m.text));
  let withheld = 0;
  messages.forEach((message, index) => {
    if (!sensitive[index]) return;
    message.text = "";
    message.withheld = true;
    withheld++;
  });
  return withheld;
}

// The rules stored text is shown under: the ingest redaction, on write and on read.
export const redacted = <T>(value: T): T =>
  redactValue(value, { homePaths: true }).value;

// A stored session as it is shown: under today's redaction, whatever rules
// it was stored under, and with only the fields a trace holds now.
function shown(record: TraceRecord): TraceRecord {
  if ("retractedAt" in record) {
    const { name, id, agent, committedAt, uploader, retractedAt } = record;
    return { name, id, agent, committedAt, uploader, retractedAt };
  }
  const { traceId, name, id, uploader, uploadedAt } = record;
  const { agent, title, model, committedAt, turns, sourcemap } = record;
  return {
    ...redacted({
      agent,
      ...(title !== undefined ? { title } : {}),
      ...(model !== undefined ? { model } : {}),
      committedAt,
      turns,
      sourcemap,
    }),
    traceId,
    name,
    id,
    uploader,
    uploadedAt,
  };
}

export async function readTrace(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
  name: string,
): Promise<TraceRecord | undefined> {
  try {
    const record = await readJson<TraceRecord>(
      bucket,
      traceKey(scope, traceId, name),
    );
    return record && shown(record);
  } catch {
    return undefined;
  }
}

// Replaces what the trace holds of the session. The client redacted it;
// what it missed is redacted here, and the messages that look sensitive are
// stored empty. Throws a SensitivityError, storing nothing, when the
// messages could not be checked.
export async function putTrace(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
  ref: { name: string; agent: Agent; id: string },
  upload: TraceUpload,
  uploader: Uploader,
  now: Date,
  check?: SensitivityCheck,
): Promise<{ withheld: number }> {
  const current = await readTrace(bucket, scope, traceId, ref.name);
  if (current && current.uploader.id !== uploader.id)
    throw new OwnershipError();
  const clean = redacted({ ...upload, agent: ref.agent });
  const withheld = await withholdSensitive(messagesOf(clean.turns), check);
  const latest = await readTrace(bucket, scope, traceId, ref.name);
  if (
    latest &&
    "retractedAt" in latest &&
    (latest.retractedAt > now.toISOString() ||
      !current ||
      !("retractedAt" in current))
  )
    throw new RetractionError();
  const stored: StoredTrace = {
    ...clean,
    traceId,
    name: ref.name,
    id: ref.id,
    uploader: { id: uploader.id, login: uploader.login, name: uploader.name },
    uploadedAt: now.toISOString(),
  };
  await bucket.put(traceKey(scope, traceId, ref.name), JSON.stringify(stored));
  return { withheld };
}

export function traceDocument(
  scope: RepoScope,
  traceId: string,
  sessions: TraceRecord[],
  now: Date,
): TraceDocument {
  return {
    version: 1,
    owner: scope.owner,
    repo: scope.repo,
    traceId,
    updatedAt: now.toISOString(),
    context: [],
    sessions: sessions
      .filter((session): session is StoredTrace => !("retractedAt" in session))
      .map(
        ({
          name,
          id,
          agent,
          title,
          model,
          committedAt,
          turns,
          sourcemap,
          uploader,
          uploadedAt,
        }) => ({
          name,
          id,
          agent,
          ...(title !== undefined ? { title } : {}),
          ...(model !== undefined ? { model } : {}),
          committedAt,
          turns: withSystemMessages(turns),
          sourcemap,
          uploader,
          uploadedAt,
        }),
      ),
  };
}

export async function readTraceDocument(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
): Promise<TraceDocument | undefined> {
  const sessions = await traceSessions(bucket, scope, traceId);
  if (!sessions.length) return undefined;
  const latest = sessions
    .map((session) =>
      "retractedAt" in session ? session.retractedAt : session.uploadedAt,
    )
    .sort()
    .at(-1)!;
  return traceDocument(scope, traceId, sessions, new Date(latest));
}

export async function retractTrace(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
  uploader: Uploader,
  now: Date,
): Promise<number | undefined> {
  const sessions = await traceSessions(bucket, scope, traceId);
  const owned = sessions.filter(
    (session) => session.uploader.id === uploader.id,
  );
  if (!owned.length) return undefined;
  let retracted = 0;
  for (const session of owned) {
    if ("retractedAt" in session) continue;
    const { name, id, agent, committedAt, uploader } = session;
    const tombstone: RetractedTrace = {
      name,
      id,
      agent,
      committedAt,
      uploader,
      retractedAt: now.toISOString(),
    };
    await bucket.put(traceKey(scope, traceId, name), JSON.stringify(tombstone));
    retracted++;
  }
  return retracted;
}

// The names of a trace's sessions.
export async function sessionNames(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
): Promise<string[]> {
  const prefix = tracePrefix(scope, traceId);
  return (await listKeys(bucket, prefix))
    .sort()
    .map((k) => k.slice(prefix.length));
}

// The sessions of a trace: one stored trace per session the commit marked.
export async function traceSessions(
  bucket: Bucket,
  scope: RepoScope,
  traceId: string,
): Promise<TraceRecord[]> {
  const names = await sessionNames(bucket, scope, traceId);
  const found = await Promise.all(
    names.map((name) => readTrace(bucket, scope, traceId, name)),
  );
  return found.filter((trace) => trace !== undefined);
}
