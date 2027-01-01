// All of a file at once, to keep it or to bring it into another, whole or not at all: with what a person did, which no tool
// says. For its owner in person alone (index.ts).
//
//   GET  /export               a line of JSON for the file (store.ts Head), then one for each candidate (One), and { end: <n> },
//                              how many they were: without it, some are missing. The bytes of the files they sent go
//                              one by one: GET /files/<attachment>
//   PUT  /import/rows?at=<n>   the export's lines, gzipped or not
//   PUT  /import/<attachment>?at=<n>   the bytes of one of the files. Both in parts of any length: a host takes 1 MB at a
//                              time. `at`: how many bytes went before; 0 starts again
//   POST /import               brings all that came into the file
//
// An import goes into an empty file, and nothing of it shows before the POST, which does it whole or not at all: one that
// stopped leaves the file empty, can be started again, and its bytes go a day later. What comes in may be anybody's making,
// so it is held to what the tools let in, and takes all that a file can have.
import { HIRING_ASKS } from "../../shared/hiring";
import { HAPPENED, MAX_HAPPENED } from "../../shared/progress";
import { ID, MAX_BYTES as MAX_FILE, ROWS } from "./files";
import { wrong, type Schema } from "./held";
import { FIELDS, GITHUB, list, object, PROFILE_FIELDS, PROOF, ROLE, SETTINGS, text, time, url, type HiringFile } from "./host";
import { tookPlace, type Head, type One, type Store } from "./store";

/** The most one candidate's line has of characters: 40 files with 200,000 each, 50 messages and the rest, as JSON may write them. */
const MAX_LINE = 64 << 20;
/** The most the lines are, as they are sent: what a host keeps of one blob. */
const MAX_ROWS = 1 << 30;

const KEY = { type: "string", pattern: "^HC-[1-9]\\d{0,8}$" } as const;
const BY = { type: "string", enum: ["person", "agent", "auto"] } as const;
const OUTBOX = { type: "string", maxLength: 40, pattern: "^[A-Z]+-\\d+$" } as const;
const AT = time("");
const ATTACHMENT = { type: "string", pattern: "^att_[\\w-]{1,100}$" } as const;

const { message: _message, summary, files: _files, refs: _refs, ...THEIRS } = FIELDS;
const CANDIDATE = object(
  {
    ...THEIRS,
    key: KEY,
    links: list(FIELDS.links.items, 40),
    files: list(object({ name: text(300), type: text(200), size: { type: "integer", minimum: 0 }, mailId: text(500), attachment: ATTACHMENT, text: text(200_000) }, "name"), 40),
    profile: object({ ...PROFILE_FIELDS, at: AT }, "roles", "schools", "projects", "credentials", "at"),
    stopAt: AT,
    summary: object({ text: summary, by: BY, at: AT, proof: PROOF }, "text", "by", "at"),
    stageAt: AT,
    firstAt: { ...AT, type: ["string", "null"] },
    stageBy: BY,
    screenRequestedAt: AT,
    rejection: object({ requestedAt: AT, outbox: OUTBOX, at: AT, goesAt: AT, sentAt: AT }),
    happened: list(object({ at: AT, what: { type: "string", enum: HAPPENED }, start: AT, end: AT, ref: text(200), told: AT }, "at", "what"), MAX_HAPPENED),
    inviteAsked: object({ at: AT, to: text(500), subject: text(300), text: text(8000), standard: { type: "boolean" } }, "at", "to", "text"),
    inviteWords: object({ subject: text(300), text: text(8000) }, "text"),
    refused: object(Object.fromEntries(HIRING_ASKS.map((what) => [what, object({ why: text(200), at: AT }, "why", "at")]))),
    interview: object({ outbox: OUTBOX, at: AT, goesAt: AT, sentAt: AT }, "outbox", "at"),
    messages: list(object({ at: AT, from: { type: "string", enum: ["candidate", "person"] }, text: text(20_000), subject: text(500), mailId: text(500), link: url() }, "at", "from", "text"), 50),
    createdAt: AT,
    createdBy: BY,
  },
  "key", "name", "role", "aim", "source", "receivedAt", "links", "files", "stage", "stageAt", "stageBy", "messages", "createdAt", "createdBy",
);
const ONE: Schema = object({ candidate: CANDIDATE, refs: list(text(600), 100_000), github: object({ ...GITHUB, graph: { ...GITHUB.graph, type: ["object", "null"] } }, "login", "graph") }, "candidate", "refs");
const HEAD: Schema = object(
  {
    hiring: { type: "integer", minimum: 1, maximum: 1 },
    roles: list(object({ ...ROLE, open: { type: "boolean" }, firstSeenAt: AT, syncedAt: AT }, "id", "title", "url", "summary", "open", "firstSeenAt", "syncedAt"), 100_000),
    rolesSync: object({ at: AT, error: text(300) }, "at"),
    rolesAsked: AT,
    settings: object(SETTINGS),
    lastKey: { type: "integer", minimum: 0, maximum: 999_999_999 },
  },
  "hiring", "roles", "settings", "lastKey",
);

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

export function exported(request: Request, store: Store): Response {
  if (request.method !== "GET") return refuse(405, "method", "GET.");
  const keys = store.keys();
  let n = -1;
  const body = new ReadableStream<Uint8Array>({
    pull(to) {
      const key = n < 0 ? undefined : keys.shift();
      const row = n < 0 ? store.head() : key === undefined ? { end: n } : store.one(key);
      if (row) n++;
      to.enqueue(new TextEncoder().encode(row ? `${JSON.stringify(row)}\n` : ""));
      if (row && "end" in row) to.close();
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson", "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

const notEmpty = () => refuse(409, "not-empty", "Only an empty file takes an import. Make a new one for it.");

/** One of an import's at a time: each goes on from what the one before it left. */
const busy = new WeakSet<HiringFile>();

export async function imported(request: Request, file: HiringFile): Promise<Response> {
  if (!file.store.empty()) return notEmpty();
  if (!file.files.keeps()) return refuse(501, "no-blobs", "This file's host keeps no attachments.");
  if (busy.has(file)) return refuse(409, "busy", "Another part of an import is on its way.");
  busy.add(file);
  try {
    const url = new URL(request.url);
    const part = url.pathname.slice("/import/".length);
    if (request.method === "POST" && !part) return await done(file);
    if (request.method === "PUT" && part) return await came(part, url.searchParams.get("at") ?? "0", new Uint8Array(await request.arrayBuffer()), file);
    return refuse(405, "method", "PUT /import/rows or /import/<attachment>, then POST /import.");
  } finally {
    busy.delete(file);
  }
}

async function came(part: string, at: string, bytes: Uint8Array, { store, files }: HiringFile): Promise<Response> {
  // Somebody was added while the bytes came.
  if (!store.empty()) return notEmpty();
  if (!bytes.length) return refuse(400, "empty", "That part is empty.");
  const rows = part === "rows";
  if (!rows && !ID.test(part)) return refuse(400, "bad-id", "A file's id is att_ and up to 100 letters, digits, dashes or underscores.");
  const before = Number(at);
  const size = before + bytes.length;
  const most = rows ? MAX_ROWS : MAX_FILE;
  if (size > most) return refuse(413, "too-big", `${rows ? "An import's rows are" : "A file is"} at most ${most >> 20} MB.`);
  if (!(await files.take(rows ? ROWS : part, bytes, before))) return refuse(409, "gap", "That part doesn't go on from the ones before it. Start again with at=0.");
  return Response.json({ size });
}

/** What is wrong with an import, in words that name a place in it and never what stands there. */
class Wrong extends Error {}

/** The stream's lines, unpacked where it is gzipped. */
async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<unknown> {
  const [look, whole] = stream.tee() as [ReadableStream<Uint8Array<ArrayBuffer>>, ReadableStream<Uint8Array<ArrayBuffer>>];
  const reader = look.getReader();
  const { value: first } = await reader.read();
  void reader.cancel();
  let rest = "";
  for await (const piece of (first?.[0] === 0x1f ? whole.pipeThrough(new DecompressionStream("gzip")) : whole).pipeThrough(new TextDecoderStream()) as unknown as AsyncIterable<string>) {
    const ends = piece.split("\n");
    ends[0] = rest + ends[0];
    rest = ends.pop()!;
    if (rest.length > MAX_LINE) throw new Wrong("a line is too long");
    for (const line of ends) yield JSON.parse(line);
  }
  if (rest) throw new Wrong("its end is missing");
}

/** Reads them all, each candidate into the table where they wait. */
async function readAll(rows: ReadableStream<Uint8Array>, store: Store): Promise<{ head: Head; candidates: number }> {
  let head: Head | undefined;
  let n = 0;
  let end: number | undefined;
  const seen = new Set<string>();
  const once = (what: string, id: string) => {
    if (seen.has(`${what} ${id}`)) throw new Wrong(`the same ${what} is in it twice`);
    seen.add(`${what} ${id}`);
  };
  for await (const line of lines(rows)) {
    if (end !== undefined) throw new Wrong("it goes on after its end");
    if (head && typeof line === "object" && line && "end" in line) {
      end = Number(line.end);
      continue;
    }
    // An older file's export.
    const c = (line as Partial<One> | null)?.candidate;
    if (Array.isArray(c?.happened)) c.happened = tookPlace(c.happened);
    const why = head ? wrong(ONE, line, `candidate ${n + 1}`) : wrong(HEAD, line, "the first line");
    if (why) throw new Wrong(why);
    if (!head) {
      head = line as Head;
      for (const r of head.roles) once("role", r.id);
      continue;
    }
    n++;
    const one = line as One;
    once("candidate", one.candidate.key);
    for (const ref of one.refs) once("ref", ref);
    for (const f of one.candidate.files) {
      if (!f.attachment) continue;
      once("attachment", f.attachment);
      if (!f.size || store.coming(f.attachment)?.size !== f.size) throw new Wrong(`the bytes of a file of candidate ${n} aren't here yet, or not all of them (PUT /import/<attachment>)`);
    }
    store.wait(one);
  }
  if (!head) throw new Wrong("there is nothing in it");
  if (end !== n) throw new Wrong(end === undefined ? "its end is missing" : "it says another number of candidates than it has");
  return { head, candidates: n };
}

async function done({ store, files, atomic, loaded }: HiringFile): Promise<Response> {
  const rows = await files.rows();
  if (!rows) return refuse(400, "no-rows", "Nothing was imported: send the rows first (PUT /import/rows).");
  store.clearWaiting();
  try {
    const { head, candidates } = await readAll(rows, store);
    // Somebody was added while it was read.
    if (!store.empty()) return notEmpty();
    atomic(() => store.load(head));
    loaded();
    void files.sweep();
    return Response.json({ candidates, roles: head.roles.length });
  } catch (e) {
    if (e instanceof Wrong) return refuse(400, "invalid", `Nothing was imported: ${e.message}.`);
    // No JSON, or no whole gzip.
    if (e instanceof SyntaxError || e instanceof TypeError) return refuse(400, "invalid", "Nothing was imported: that is no export of a Hiring file.");
    throw e;
  } finally {
    store.clearWaiting();
  }
}
