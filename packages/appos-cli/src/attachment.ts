// A copy of assistant-ui/board packages/cli/src/attachment.ts at aa5bfb454d379ebe66a8223060b6eff14f273153: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * Where `board attachment get <id>` finds a file (AUI-270). A board serves its messages' files; the person's workspace
 * serves its Inbox entries' and its session thread's (the Inbox's `GET /api/inbox/attachments/<id>`, as the page
 * fetches them). `--board <PREFIX>` asks that board alone, `--board INBOX` the workspace alone; without it, the
 * workspace first (a session file is found in one request), then each attached board in turn, until one has it.
 */
import { Usage } from "./args.ts";
import { NONE, type Attached } from "./boards.ts";
import { Refused, type BoardClient } from "./client.ts";
import { INBOX_LANE } from "./inbox.ts";

export type AttachmentFile = Awaited<ReturnType<BoardClient["attachment"]>>;
/** A place a file may be: a board by its prefix, or the workspace (INBOX). */
export type FilePlace = { prefix: string; client: Pick<BoardClient, "attachment"> };

const NO_WORKSPACE = "No workspace of yours is attached here. Run: board workspace attach <url>   (its URL, from the Board page's Your workspace)";

/** The places to look in, in order, for `--board` (or none) over what is attached here. */
export function filePlaces(wanted: string | undefined, boards: Attached[], inbox: FilePlace["client"] | undefined): FilePlace[] {
  const own = inbox && { prefix: INBOX_LANE, client: inbox };
  const upper = wanted?.toUpperCase();
  if (upper === INBOX_LANE) {
    if (!own) throw new Usage(NO_WORKSPACE);
    return [own];
  }
  if (upper) {
    const found = boards.find((b) => b.prefix === upper);
    if (!found) throw new Usage(`No attached board has the prefix ${upper}. Attached: ${[...boards.map((b) => b.prefix), ...(own ? [`${INBOX_LANE} (your workspace)`] : [])].join(", ") || "none"}.`);
    return [found];
  }
  if (!own && !boards.length) throw new Usage(NONE);
  return [...(own ? [own] : []), ...boards];
}

const placeName = (prefix: string) => (prefix === INBOX_LANE ? `your workspace (${INBOX_LANE})` : prefix);
/** No such file there (an older Inbox: no such route). */
const notFound = (error: unknown) => error instanceof Refused && error.status === 404 && (error.code === "not_found" || error.code === "not-found");
/** It can't be there: no such file, or a board that keeps no files. */
const absent = (error: unknown) => notFound(error) || (error instanceof Refused && error.code === "capability_off");

/**
 * The file from the first place that has it. Named alone (--board), it says that place has none, and any other refusal
 * is that place's own. Looked for: none had it says where it looked; a place that couldn't be asked is named with why.
 */
export async function findAttachment(id: string, places: FilePlace[]): Promise<{ prefix: string; file: AttachmentFile }> {
  const missing: string[] = [];
  const failed: { prefix: string; error: unknown }[] = [];
  for (const place of places) {
    try {
      return { prefix: place.prefix, file: await place.client.attachment(id) };
    } catch (error) {
      if (places.length === 1 && !notFound(error)) throw error;
      if (absent(error)) missing.push(place.prefix);
      else failed.push({ prefix: place.prefix, error });
    }
  }
  if (failed.length === places.length) throw failed[0]!.error;
  const looked = missing.map(placeName);
  const where = looked.length === 1 ? looked[0]! : `${looked.slice(0, -1).join(", ")} or ${looked.at(-1)}`;
  if (!failed.length) {
    const head = places.length === 1 ? `${where.charAt(0).toUpperCase()}${where.slice(1)} has no file with the id ${id}.` : `No file with the id ${id} in ${where}.`;
    throw new Refused({ code: "no_file", status: 404, message: head });
  }
  const why = failed.map((f) => `${placeName(f.prefix)} couldn't be asked (${f.error instanceof Error ? f.error.message : String(f.error)})`).join("; ");
  throw new Error(`No file with the id ${id} in ${where}; ${why}. Try again, or name the place with --board <PREFIX> (INBOX: your workspace).`);
}
