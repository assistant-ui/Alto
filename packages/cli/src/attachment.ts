/**
 * Where `alto inbox attachment get <id>` finds a file (AUI-270). An inbox serves its messages' files; the person's workspace
 * serves its session thread's (`GET /api/triage/attachments/<id>`, as the page
 * fetches them). `--board <PREFIX>` asks that inbox alone, `--board TRIAGE` the workspace alone; without it, the
 * workspace first (a session file is found in one request), then the inboxes attached here, then the others it links.
 */
import { Refused, refusedByCaller, type BoardClient, type OnWait } from "./client.ts";
import type { BoardEntry } from "./config.ts";
import { identityOf } from "./identity.ts";
import { combinedFailure, failures, findPlace, placeName, type Linked } from "./places.ts";
import { TRIAGE_LANE, triageClient } from "./triage.ts";

export type AttachmentFile = Awaited<ReturnType<BoardClient["attachment"]>>;
/** A place a file may be: an inbox by its prefix, or the workspace (INBOX). */
export type FilePlace = { prefix: string; workspace?: true; client: Pick<BoardClient, "attachment" | "entry"> };

/** No such file there. */
const notFound = (error: unknown) => error instanceof Refused && error.status === 404 && error.code === "not_found";
/** Only a final, coded reply confirms that the file is missing or the inbox keeps no files. */
const absent = (error: unknown) =>
  error instanceof Refused &&
  refusedByCaller(error) &&
  (notFound(error) || error.code === "capability_off");

/**
 * The file from the first place that has it. Named alone (--board), it says that place has none, and any other refusal
 * is that place's own. Looked for: none had it says where it looked; a place that couldn't be asked is named with why.
 */
export async function findAttachment(onWait: OnWait, id: string, wanted: string | undefined, linked: Linked): Promise<{ prefix: string; entry: BoardEntry; file: AttachmentFile }> {
  const triage = triageClient(onWait, identityOf());
  const r = await findPlace<FilePlace, AttachmentFile>(onWait, wanted, triage && { prefix: TRIAGE_LANE, workspace: true, client: triage }, ({ prefix, client }) => ({ prefix, client }), linked, (place) => place.client.attachment(id), absent, notFound);
  if (r.found) return { prefix: r.found.place.prefix, entry: r.found.place.client.entry, file: r.found.value };
  const looked = r.missing.map(placeName);
  const where = looked.length === 1 ? looked[0]! : `${looked.slice(0, -1).join(", ")} or ${looked.at(-1)}`;
  if (!r.failed.length) {
    const head = looked.length === 1 ? `${where.charAt(0).toUpperCase()}${where.slice(1)} has no file with the id ${id}.` : `No file with the id ${id} in ${where}.`;
    throw new Refused({ code: "no_file", status: 404, message: head });
  }
  const message = `No file with the id ${id} in ${where}; ${failures(r.failed)}. Try again, or name the place with --board <PREFIX> (TRIAGE: your workspace).`;
  throw combinedFailure(r.failed, message);
}
