/**
 * `alto drive …`: the person's file tree in the Alto cloud (workers/cloud/files/drive/tree.ts), on the CLI's
 * own sign-in (`alto login <host>`): the device login's access token as the bearer at `/api/cloud/cli/drive`, as the
 * signed-in page asks `/api/cloud/drive`. Nothing here prints a token.
 *
 *   alto drive [ls] [--all] [--json]           their folders and the files they own, each file by its path and id
 *   alto drive rename <file> <new name>         renames one of their files: <file> is its id, its path or its name
 *   alto drive rm <file>                        moves one of their files to Trash (30 days, then gone for good)
 *   alto drive restore <file>                   takes one back out of Trash
 *
 * Trash and restore are the file's own calls (`_delete`, `_restore` at its CLI URL, on an app token for its app), the
 * ones Alto's Files app makes, so only the file's owner may. Deleting for good (`_purge`) stays a person's act in
 * Alto: the cloud refuses it from a CLI.
 *
 * All take `--host <host>`: the Alto site by default (site.ts signedInSite, ALTO_SITE: another).
 * Renaming onto a name taken in the file's folder is refused (`name-taken`), as in Alto; the file's address changes.
 */
import { Usage, flag, has, parseArgs } from "./args.ts";
import { SignedOut, bearer, deviceHeaders, forgetToken } from "./auth.ts";
import { Refused, hostOrigin, type Out } from "./host.ts";
import { DEFAULT_SITE, OLD_SITE, signedInSite } from "./site.ts";

const ROUTE = "/api/cloud/cli/drive";


type DriveFolder = { id: string; name: string; parent: string };
type DriveFile = { id: string; app: string; name: string; folder: string; named?: true; trashed?: number };
export type Drive = { folders: DriveFolder[]; files: DriveFile[] };

/** The cloud's answer to a drive call, or why it refused. */
async function answerOf(host: string, res: Response): Promise<unknown> {
  const answer = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  if (res.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: alto login ${host}`);
  if (!res.ok) {
    const code = typeof answer?.error === "string" ? answer.error : `http-${res.status}`;
    throw new Refused(code, typeof answer?.message === "string" ? answer.message : `${host} answered ${res.status} (${code}).`, res.status);
  }
  return answer;
}

/** The cloud host: --host, else the Alto site (site.ts). */
const cloudHost = (given: string | undefined) => hostOrigin(given ?? signedInSite());

async function call(host: string, init: RequestInit): Promise<unknown> {
  const to = `${host}${ROUTE}`;
  const res = await fetch(to, { ...init, headers: { ...(await deviceHeaders(host, init.method ?? "GET", to)), accept: "application/json", ...(init.headers as Record<string, string>) } });
  return answerOf(host, res);
}

async function readDrive(host: string): Promise<Drive> {
  const answer = (await call(host, { method: "GET" })) as Partial<Drive> | null;
  // A body cut short or of another shape is no answer, not an empty Drive.
  if (!Array.isArray(answer?.folders) || !Array.isArray(answer.files)) throw new Refused("bad-answer", `${host} answered with no list of your files. Try again.`);
  return { folders: answer.folders, files: answer.files };
}

function drivePaths(drive: Drive) {
  let byId: Map<string, DriveFolder> | undefined;
  /** A folder's path from the top ("" for the top), each name joined by "/". */
  function folder(id: string): string {
    // Exact IDs and empty searches never need to read folder entries.
    byId ??= new Map(drive.folders.map((f) => [f.id, f]));
    const names: string[] = [];
    const seen = new Set<string>();
    for (let at = byId.get(id); at && !seen.has(at.id); at = byId.get(at.parent)) {
      seen.add(at.id);
      names.unshift(at.name);
    }
    return names.join("/");
  }
  return { folder, file: (f: DriveFile) => [folder(f.folder), f.name].filter(Boolean).join("/") };
}

/** What the cloud tells two names apart by: case doesn't count, nor the Unicode form a name is written in (a Mac's is decomposed). This package is packed alone, so the rule is written out here. */
const nameKey = (name: string) => name.normalize("NFC").toLowerCase().normalize("NFC");

const key = (path: string) =>
  nameKey(
    path
      .split("/")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("/"),
  );

/**
 * The file <which> names among those not in Trash (`inTrash`: among those in it): its id, else its path, else its name
 * when only one file has it.
 */
function findFile(drive: Drive, which: string, inTrash = false): DriveFile {
  const live = drive.files.filter((f) => (f.trashed !== undefined) === inTrash);
  const byId = live.find((f) => f.id === which);
  if (byId) return byId;
  const path = drivePaths(drive);
  const byPath = live.filter((f) => key(path.file(f)) === key(which));
  if (byPath.length === 1) return byPath[0]!;
  const byName = live.filter((f) => nameKey(f.name) === nameKey(which.trim()));
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new Usage(`${byName.length} of your files are called ${JSON.stringify(which)}: name one by its path or id (${byName.map((f) => f.id).join(", ")}).`);
  throw new Usage(
    inTrash
      ? `None of your files in Trash is ${JSON.stringify(which).slice(0, 120)} (alto drive ls --all lists them).`
      : `None of your files is ${JSON.stringify(which).slice(0, 120)} (alto drive ls lists them, each by its path and id).`,
  );
}

/** One of the file's own calls (`_delete`, `_restore`) at its CLI URL, on an app token for its app. */
async function fileCall(host: string, file: DriveFile, op: "_delete" | "_restore", body: unknown): Promise<unknown> {
  const entry = { url: `${host}/api/cloud/cli/app/${encodeURIComponent(file.app)}/actor/${file.id}`, name: file.name };
  const send = async () => {
    const token = await bearer(entry);
    return fetch(`${entry.url}/${op}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });
  };
  let res = await send();
  // An app token cached here that the cloud no longer takes: once more with a new one.
  if (res.status === 401) {
    forgetToken(entry);
    res = await send();
  }
  return answerOf(host, res);
}

/** Moves one of the person's files to Trash, where it stays 30 days. */
async function trashFile(host: string, which: string): Promise<DriveFile> {
  const file = findFile(await readDrive(host), which);
  await fileCall(host, file, "_delete", { title: file.name });
  return file;
}

/** Takes one of the person's files out of Trash: its name back, or the next free one (workers/cloud/files/drive/tree.ts restore). */
async function restoreFile(host: string, which: string): Promise<{ file: DriveFile; name: string }> {
  const file = findFile(await readDrive(host), which, true);
  const answer = (await fileCall(host, file, "_restore", {})) as { title?: unknown } | null;
  // Read again: a restore may move it too (into its deleted folder, which comes back with it).
  const back = (await readDrive(host)).files.find((f) => f.app === file.app && f.id === file.id) ?? file;
  return { file: back, name: typeof answer?.title === "string" ? answer.title : back.name };
}

async function renameFile(host: string, which: string, name: string): Promise<{ from: DriveFile; to: DriveFile }> {
  if (!name.trim()) throw new Usage("Give the new name: alto drive rename <file> <new name>.");
  const from = findFile(await readDrive(host), which);
  try {
    // The cloud answers { file } (workers/cloud/files/drive/owner.ts Drive.change).
    const answer = (await call(host, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "rename", app: from.app, id: from.id, name }) })) as { file?: DriveFile } | null;
    if (!answer?.file || typeof answer.file.name !== "string") throw new Refused("bad-answer", `${host} renamed it but didn't say to what: alto drive ls shows it.`);
    return { from, to: answer.file };
  } catch (error) {
    if (error instanceof Refused && (error.code === "name-taken" || error.code === "bad-name")) throw new Usage(error.message);
    throw error;
  }
}

export const DRIVE_HELP = `  alto drive [ls] [--all] [--json]
                                  Your folders and the files you own in the Alto cloud, each file by its path and
                                  id (--all: those in Trash too).
  alto drive rename <file> <new name>
                                  Rename one of your files: <file> is its id, its path or its name. Refused when the
                                  name is taken in its folder.
  alto drive rm <file>            Move one of your files to Trash; it is deleted for good after 30 days. To delete it
                                  now, use Delete forever in Trash.
  alto drive restore <file>       Take one of your files back out of Trash (alto drive ls --all lists them).
  Every drive command takes --host <host> (default: ALTO_SITE, else ${DEFAULT_SITE}) and uses your
  sign-in there (alto login <host>). Signed in only at its older address, ${OLD_SITE}, it uses that.`;

/** `alto drive …`. */
export async function driveCommand(given: string[], io: Out): Promise<number> {
  const parsed = parseArgs(given, ["json", "all", "help"]);
  // Help before anything acts (`rm <file> --help` prints it; `rm -- --help` is a file called --help).
  if (has(parsed, "help")) {
    io.out(DRIVE_HELP);
    return 0;
  }
  const unknown = Object.keys(parsed.flags).filter((f) => !["host", "json", "all"].includes(f));
  if (unknown.length) throw new Usage(`alto drive doesn't take ${unknown.map((f) => `--${f}`).join(", ")}. It takes --host, --json, --all and --help.`);
  if (has(parsed, "host") && !flag(parsed, "host")) throw new Usage("--host takes a value.");
  const host = cloudHost(flag(parsed, "host"));
  const json = has(parsed, "json");
  const [sub = "ls", ...rest] = parsed._;
  switch (sub) {
    case "ls": {
      const drive = await readDrive(host);
      const all = has(parsed, "all");
      const files = drive.files.filter((f) => all || f.trashed === undefined);
      const path = drivePaths(drive);
      if (json) {
        io.out(JSON.stringify({ host, folders: drive.folders.map((f) => ({ ...f, path: path.folder(f.id) })), files: files.map((f) => ({ ...f, path: path.file(f) })) }));
        return 0;
      }
      const rows = [
        ...drive.folders.map((f) => ({ path: `${path.folder(f.id)}/`, rest: "" })),
        ...files.map((f) => ({ path: path.file(f), rest: `  ${f.id}${f.trashed !== undefined ? "  (in Trash)" : ""}` })),
      ].sort((a, b) => a.path.localeCompare(b.path));
      io.out(rows.length ? rows.map((r) => `${r.path}${r.rest}`).join("\n") : `No files of yours on ${host}.`);
      return 0;
    }
    case "rename": {
      const [which, ...words] = rest;
      if (!which || !words.length) throw new Usage("Usage: alto drive rename <file> <new name> (<file>: its id, its path or its name; alto drive ls lists them).");
      const { from, to } = await renameFile(host, which, words.join(" "));
      io.out(json ? JSON.stringify(to) : to.name === from.name ? `${to.id} is called ${JSON.stringify(to.name)} already.` : `Renamed ${JSON.stringify(from.name)} to ${JSON.stringify(to.name)} (${to.id}).`);
      return 0;
    }
    case "rm": {
      const which = rest.join(" ");
      if (!which.trim()) throw new Usage("Usage: alto drive rm <file> (<file>: its id, its path or its name; alto drive ls lists them).");
      const file = await trashFile(host, which);
      io.out(json ? JSON.stringify({ ...file, trashed: true }) : `Moved ${JSON.stringify(file.name)} to Trash (${file.id}): alto drive restore ${file.id} brings it back within 30 days.`);
      return 0;
    }
    case "restore": {
      const which = rest.join(" ");
      if (!which.trim()) throw new Usage("Usage: alto drive restore <file> (<file>: its id, its path or its name; alto drive ls --all lists those in Trash).");
      const { file, name } = await restoreFile(host, which);
      const { trashed: _, ...back } = file;
      io.out(json ? JSON.stringify({ ...back, name }) : `Restored ${JSON.stringify(name)} (${file.id}).`);
      return 0;
    }
    case "help":
    case "--help":
    case "-h":
      io.out(DRIVE_HELP);
      return 0;
    default:
      io.err(`alto drive: no command ${JSON.stringify(sub)}.`);
      io.err(DRIVE_HELP);
      return 2;
  }
}
