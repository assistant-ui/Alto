/**
 * Where `board attachment get <id>` finds a file (AUI-270). A board serves its messages' files; the person's workspace
 * serves its session thread's (`GET /api/triage/attachments/<id>`, as the page
 * fetches them). `--board <PREFIX>` asks that board alone, `--board TRIAGE` the workspace alone; without it, the
 * workspace first (a session file is found in one request), then the boards attached here, then the others it links.
 */
import { attached, sameBoardUrl, type Attached } from "./boards.ts";
import { Refused, type BoardClient } from "./client.ts";
import { identityOf } from "./identity.ts";
import { isTriage } from "./text.ts";
import { TRIAGE_LANE, triageClient } from "./triage.ts";
import { firstPlace, placesFor } from "./places.ts";

export type AttachmentFile = Awaited<ReturnType<BoardClient["attachment"]>>;
/** A place a file may be: a board by its prefix, or the workspace (INBOX). */
export type FilePlace = { prefix: string; client: Pick<BoardClient, "attachment"> };

const placeName = (prefix: string) => (prefix === TRIAGE_LANE ? "your workspace" : prefix);
/** No such file there. */
const notFound = (error: unknown) => error instanceof Refused && error.status === 404 && error.code === "not_found";
/** It can't be there: no such file, or a board that keeps no files. */
const absent = (error: unknown) => notFound(error) || (error instanceof Refused && error.code === "capability_off");
const failures = (failed: { place: FilePlace; error: unknown }[]) =>
  failed.map(({ place, error }) => `${placeName(place.prefix)} couldn't be asked (${error instanceof Error ? error.message : String(error)})`).join("; ");

/**
 * The file from the first place that has it. Named alone (--board), it says that place has none, and any other refusal
 * is that place's own. Looked for: none had it says where it looked; a place that couldn't be asked is named with why.
 */
export async function findAttachment(id: string, wanted: string | undefined, linked: (prefix?: string) => Promise<Attached[]>): Promise<{ prefix: string; file: AttachmentFile }> {
  const identity = identityOf();
  const prefix = wanted?.toUpperCase();
  const boards = prefix === "TRIAGE" ? [] : attached(identity);
  const triage = triageClient(identity);
  const own = triage && { prefix: TRIAGE_LANE, client: triage };
  // A prefix attached here already names one destination, even when the workspace is down.
  if (prefix && own && !isTriage(prefix) && !boards.some((b) => b.prefix === prefix)) boards.push(...(await linked(prefix)));
  const places = placesFor<FilePlace>(prefix, boards, own, (b) => b);
  const ask = (place: FilePlace) => place.client.attachment(id);
  // Discovery can fail. A file already found in the workspace or here does not depend on it.
  const searchLinks = !prefix && !!own;
  const r = await firstPlace(places, ask, absent, searchLinks ? () => true : notFound);
  if (r.found) return { prefix: r.found.place.prefix, file: r.found.value };
  if (searchLinks) {
    const links = await linked().catch((error: unknown) => {
      if (!r.failed.length) throw error;
      throw new Error(`${failures(r.failed)}. Your workspace couldn't list its inboxes`, { cause: error });
    });
    const others = links.filter((b) => !boards.some((here) => sameBoardUrl(here.entry.url, b.entry.url)));
    const more = await firstPlace(others, ask, absent, () => true);
    if (more.found) return { prefix: more.found.place.prefix, file: more.found.value };
    r.missing.push(...more.missing);
    r.failed.push(...more.failed);
  }
  if (!r.missing.length && r.failed.length === 1) throw r.failed[0]!.error;
  const looked = r.missing.map((p) => placeName(p.prefix));
  if (!looked.length) throw new Error(`${failures(r.failed)}. Try again, or name the place with --board <PREFIX>.`);
  const where = looked.length === 1 ? looked[0]! : `${looked.slice(0, -1).join(", ")} or ${looked.at(-1)}`;
  if (!r.failed.length) {
    const head = looked.length === 1 ? `${where.charAt(0).toUpperCase()}${where.slice(1)} has no file with the id ${id}.` : `No file with the id ${id} in ${where}.`;
    throw new Refused({ code: "no_file", status: 404, message: head });
  }
  throw new Error(`No file with the id ${id} in ${where}; ${failures(r.failed)}. Try again, or name the place with --board <PREFIX> (TRIAGE: your workspace).`);
}
