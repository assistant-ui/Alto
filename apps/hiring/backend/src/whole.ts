// All of a file at once, to keep it or to bring it into another: with its dates and who did what, which the tools, whose
// every write is now and the agent's, can't say. For its owner in person alone (index.ts).
//
//   GET  /export   { hiring: 1, candidates, refs, github, roles, settings, … } (store.ts Whole)
//   POST /import   takes the same into an empty file, whole or not at all. Gzipped too: a host takes 1 MB at a time,
//                  some 1,500 candidates then, and an export that is longer can't come back as it is
//
// The bytes of the files candidates sent go one by one: GET /files/<attachment>, and after the import PUT /files/<attachment>.
// What comes in may be anybody's making, so it is held to what the tools let in.
import { wrong, type Schema } from "./held";
import { FIELDS, GITHUB, list, object, PROFILE_FIELDS, ROLE, SETTINGS, text, time, url, type HiringFile } from "./host";
import type { Store, Whole } from "./store";

/** The most an import is once it is unpacked. */
const MAX_BYTES = 32 << 20;

const KEY = { type: "string", pattern: "^HC-[1-9]\\d{0,8}$" } as const;
const BY = { type: "string", enum: ["person", "agent", "auto"] } as const;
const OUTBOX = { type: "string", maxLength: 40, pattern: "^[A-Z]+-\\d+$" } as const;
const AT = time("");
const ATTACHMENT = { type: "string", pattern: "^att_[\\w-]{1,100}$" } as const;

const { message: _message, summary, files: _files, ...THEIRS } = FIELDS;
const CANDIDATE = object(
  {
    ...THEIRS,
    key: KEY,
    links: list(FIELDS.links.items, 40),
    files: list(object({ name: text(300), type: text(200), size: { type: "integer", minimum: 0 }, mailId: text(500), attachment: ATTACHMENT, text: text(200_000) }, "name"), 40),
    profile: object({ ...PROFILE_FIELDS, at: AT }, "roles", "schools", "projects", "credentials", "at"),
    summary: object({ text: summary, by: BY, at: AT }, "text", "by", "at"),
    stageAt: AT,
    stageBy: BY,
    screenRequestedAt: AT,
    rejection: object({ requestedAt: AT, outbox: OUTBOX, at: AT, sentAt: AT }),
    inviteAsked: object({ at: AT, to: text(500), subject: text(300), text: text(8000) }, "at", "to", "text"),
    interview: object({ outbox: OUTBOX, at: AT, sentAt: AT }, "outbox", "at"),
    messages: list(object({ at: AT, from: { type: "string", enum: ["candidate", "person"] }, text: text(20_000), subject: text(500), mailId: text(500), link: url() }, "at", "from", "text"), 50),
    createdAt: AT,
    createdBy: BY,
  },
  "key", "name", "role", "aim", "source", "receivedAt", "links", "files", "stage", "stageAt", "stageBy", "messages", "createdAt", "createdBy",
);
const WHOLE: Schema = object(
  {
    hiring: { type: "integer", minimum: 1, maximum: 1 },
    candidates: list(CANDIDATE, 20_000),
    refs: list(object({ ref: text(600), key: KEY }, "ref", "key"), 1_000_000),
    github: { type: "object" },
    roles: list(object({ ...ROLE, open: { type: "boolean" }, firstSeenAt: AT, syncedAt: AT }, "id", "title", "url", "summary", "open", "firstSeenAt", "syncedAt"), 1000),
    rolesSync: object({ at: AT, error: text(300) }, "at"),
    rolesAsked: AT,
    settings: object(SETTINGS),
    lastKey: { type: "integer", minimum: 0, maximum: 999_999_999 },
  },
  "hiring", "candidates", "refs", "github", "roles", "settings", "lastKey",
);
const FOUND: Schema = object({ ...GITHUB, graph: { ...GITHUB.graph, type: ["object", "null"] } }, "login", "graph");

const refuse = (status: number, error: string, message: string) => Response.json({ error, message }, { status });

/** What is wrong with it first. It names a place in it, never what stands there. */
function wrongIn(from: Whole): string | undefined {
  const why = wrong(WHOLE, from, "import");
  if (why) return why;
  const keys = from.candidates.map((c) => c.key);
  const there = new Set(keys);
  const attachments = from.candidates.flatMap((c) => c.files.flatMap((f) => f.attachment ?? []));
  for (const [of, all] of Object.entries({ candidate: keys, attachment: attachments, role: from.roles.map((r) => r.id), ref: from.refs.map((r) => r.ref) })) if (new Set(all).size !== all.length) return `a ${of} is in it twice`;
  if (from.candidates.some((c) => c.files.some((f) => f.attachment && !f.size))) return "an attachment needs its size";
  if (from.refs.some((r) => !there.has(r.key))) return "a ref is of no candidate in it";
  for (const [key, found] of Object.entries(from.github)) {
    if (!there.has(key)) return "a GitHub is of no candidate in it";
    const no = wrong(FOUND, found, `import.github.${key}`);
    if (no) return no;
  }
  return undefined;
}

/** The body, unpacked where it is gzipped; undefined: it is too long. */
async function read(request: Request): Promise<string | undefined> {
  const sent = new Uint8Array(await request.arrayBuffer());
  const packed = sent[0] === 0x1f && sent[1] === 0x8b;
  const body = new Blob([sent]).stream();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for await (const part of (packed ? body.pipeThrough(new DecompressionStream("gzip")) : body) as unknown as AsyncIterable<Uint8Array<ArrayBuffer>>) {
    if ((size += part.byteLength) > MAX_BYTES) return undefined;
    parts.push(part);
  }
  return new Blob(parts).text();
}

export function exported(request: Request, store: Store): Response {
  if (request.method !== "GET") return refuse(405, "method", "GET.");
  return Response.json(store.whole(), { headers: { "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

export async function imported(request: Request, file: HiringFile): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "method", "POST.");
  let from: Whole;
  try {
    const body = await read(request);
    if (body === undefined) return refuse(413, "too-big", `An import is at most ${MAX_BYTES >> 20} MB.`);
    from = JSON.parse(body) as Whole;
  } catch {
    return refuse(400, "invalid", "That is no export of a Hiring file.");
  }
  const why = wrongIn(from);
  if (why) return refuse(400, "invalid", `Nothing was imported: ${why}.`);
  if (!file.store.empty()) return refuse(409, "not-empty", "Only an empty file takes an import. Make a new one for it.");
  file.atomic(() => file.store.load(from));
  file.loaded();
  return Response.json({ candidates: from.candidates.length, roles: from.roles.length });
}
