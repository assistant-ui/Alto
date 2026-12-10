/**
 * `appos drive …`: the person's file tree in the appOS cloud (appOS docs/backend.md, "Files and folders"), on the CLI's
 * own sign-in (`appos login <host>`): the device login's access token as the bearer at `/api/cloud/cli/drive`, as the
 * signed-in page asks `/api/cloud/drive`. Nothing here prints a token.
 *
 *   appos drive [ls] [--all] [--json]           their folders and the files they own, each file by its path and id
 *   appos drive rename <file> <new name>         renames one of their files: <file> is its id, its path or its name
 *
 * Both take `--host <host>`: the cloud at https://appos.assistant-ui.workers.dev by default (APPOS_CLOUD_URL: another).
 * Renaming onto a name taken in the file's folder is refused (`name-taken`), as in appOS; the file's address changes.
 */
import { Usage } from "./args.ts";
import { SignedOut, deviceToken } from "./auth.ts";
import { hostOrigin } from "./host.ts";

export const DEFAULT_CLOUD = "https://appos.assistant-ui.workers.dev";
const ROUTE = "/api/cloud/cli/drive";

type Out = { out: (text: string) => void; err: (text: string) => void };
type Deps = { fetch?: typeof fetch; sleep?: (ms: number) => Promise<void> };

export type DriveFolder = { id: string; name: string; parent: string };
export type DriveFile = { id: string; app: string; name: string; folder: string; named?: true; trashed?: number };
export type Drive = { folders: DriveFolder[]; files: DriveFile[] };

export class DriveRefused extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** The cloud host: --host, else APPOS_CLOUD_URL, else appOS's cloud. */
export const cloudHost = (given: string | undefined, env: NodeJS.ProcessEnv = process.env) => hostOrigin(given ?? env.APPOS_CLOUD_URL ?? DEFAULT_CLOUD);

async function call(host: string, init: RequestInit, deps: Deps): Promise<unknown> {
  const fetcher = deps.fetch ?? fetch;
  let token: string;
  try {
    token = await deviceToken(host, fetcher, deps.sleep);
  } catch (error) {
    if (error instanceof SignedOut) throw new SignedOut(host, `Not signed in to ${host}. Run: appos login ${host}`);
    throw error;
  }
  const res = await fetcher(`${host}${ROUTE}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: "application/json", ...(init.headers as Record<string, string>) } });
  const answer = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  if (res.status === 401) throw new SignedOut(host, `${host} refused your sign-in. Run: appos login ${host}`);
  if (!res.ok) {
    const code = typeof answer?.error === "string" ? answer.error : `http-${res.status}`;
    throw new DriveRefused(code, typeof answer?.message === "string" ? answer.message : `${host} answered ${res.status} (${code}).`);
  }
  return answer;
}

export async function readDrive(host: string, deps: Deps = {}): Promise<Drive> {
  const answer = (await call(host, { method: "GET" }, deps)) as Partial<Drive> | null;
  return { folders: Array.isArray(answer?.folders) ? answer.folders : [], files: Array.isArray(answer?.files) ? answer.files : [] };
}

/** A folder's path from the top ("" for the top), each name joined by "/". */
export function folderPath(drive: Drive, id: string): string {
  const byId = new Map(drive.folders.map((f) => [f.id, f]));
  const names: string[] = [];
  const seen = new Set<string>();
  for (let at = byId.get(id); at && !seen.has(at.id); at = byId.get(at.parent)) {
    seen.add(at.id);
    names.unshift(at.name);
  }
  return names.join("/");
}

export const filePath = (drive: Drive, file: DriveFile) => [folderPath(drive, file.folder), file.name].filter(Boolean).join("/");

const key = (path: string) =>
  path
    .split("/")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join("/")
    .toLowerCase();

/** The file <which> names among those not in Trash: its id, else its path, else its name when only one file has it. */
export function findFile(drive: Drive, which: string): DriveFile {
  const live = drive.files.filter((f) => f.trashed === undefined);
  const byId = live.find((f) => f.id === which);
  if (byId) return byId;
  const byPath = live.filter((f) => key(filePath(drive, f)) === key(which));
  if (byPath.length === 1) return byPath[0]!;
  const byName = live.filter((f) => f.name.toLowerCase() === which.trim().toLowerCase());
  if (byName.length === 1) return byName[0]!;
  if (byName.length > 1) throw new Usage(`${byName.length} of your files are called ${JSON.stringify(which)}: name one by its path or id (${byName.map((f) => f.id).join(", ")}).`);
  throw new Usage(`None of your files is ${JSON.stringify(which).slice(0, 120)} (appos drive ls lists them, each by its path and id).`);
}

export async function renameFile(host: string, which: string, name: string, deps: Deps = {}): Promise<{ from: DriveFile; to: DriveFile }> {
  if (!name.trim()) throw new Usage("Give the new name: appos drive rename <file> <new name>.");
  const from = findFile(await readDrive(host, deps), which);
  try {
    // The cloud answers { file } (cloud/worker.ts Drive.change).
    const answer = (await call(host, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op: "rename", app: from.app, id: from.id, name }) }, deps)) as { file?: DriveFile } | null;
    if (!answer?.file || typeof answer.file.name !== "string") throw new DriveRefused("bad-answer", `${host} renamed it but didn't say to what: appos drive ls shows it.`);
    return { from, to: answer.file };
  } catch (error) {
    if (error instanceof DriveRefused && (error.code === "name-taken" || error.code === "bad-name")) throw new Usage(error.message);
    throw error;
  }
}

export const DRIVE_HELP = `  appos drive [ls] [--all] [--json]
                                  Your folders and the files you own in the appOS cloud, each file by its path and
                                  id (--all: those in Trash too).
  appos drive rename <file> <new name>
                                  Rename one of your files: <file> is its id, its path or its name. Refused when the
                                  name is taken in its folder.
                                  Both take --host <host> (default: APPOS_CLOUD_URL, else ${DEFAULT_CLOUD}), on
                                  your sign-in there (appos login <host>).`;

const option = (argv: string[], name: string) => {
  const at = argv.findIndex((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (at === -1) return { argv, value: undefined };
  const inline = argv[at]!.startsWith(`--${name}=`);
  const value = inline ? argv[at]!.slice(name.length + 3) : argv[at + 1];
  if (!value || value.startsWith("--")) throw new Usage(`--${name} takes a value.`);
  return { argv: [...argv.slice(0, at), ...argv.slice(at + (inline ? 1 : 2))], value };
};

/** `appos drive …`. */
export async function driveCommand(given: string[], io: Out, deps: Deps = {}): Promise<number> {
  const { argv, value } = option(given, "host");
  const host = cloudHost(value);
  const json = argv.includes("--json");
  const args = argv.filter((a) => a !== "--json" && a !== "--all");
  const [sub = "ls", ...rest] = args;
  switch (sub) {
    case "ls":
    case "list": {
      const drive = await readDrive(host, deps);
      const all = argv.includes("--all");
      const files = drive.files.filter((f) => all || f.trashed === undefined);
      if (json) {
        io.out(JSON.stringify({ host, folders: drive.folders.map((f) => ({ ...f, path: folderPath(drive, f.id) })), files: files.map((f) => ({ ...f, path: filePath(drive, f) })) }));
        return 0;
      }
      const rows = [
        ...drive.folders.map((f) => ({ path: `${folderPath(drive, f.id)}/`, rest: "" })),
        ...files.map((f) => ({ path: filePath(drive, f), rest: `  ${f.id}${f.trashed !== undefined ? "  (in Trash)" : ""}` })),
      ].sort((a, b) => a.path.localeCompare(b.path));
      io.out(rows.length ? rows.map((r) => `${r.path}${r.rest}`).join("\n") : `No files of yours on ${host}.`);
      return 0;
    }
    case "rename": {
      const [which, ...words] = rest;
      if (!which || !words.length) throw new Usage("Usage: appos drive rename <file> <new name> (<file>: its id, its path or its name; appos drive ls lists them).");
      const { from, to } = await renameFile(host, which, words.join(" "), deps);
      io.out(json ? JSON.stringify(to) : to.name === from.name ? `${to.id} is called ${JSON.stringify(to.name)} already.` : `Renamed ${JSON.stringify(from.name)} to ${JSON.stringify(to.name)} (${to.id}).`);
      return 0;
    }
    case "help":
    case "--help":
    case "-h":
      io.out(DRIVE_HELP);
      return 0;
    default:
      io.err(DRIVE_HELP);
      return 2;
  }
}
