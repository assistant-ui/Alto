// Who is in each of a person's shared files (ShellEntry GET /actors/people), for Browse alone. A call of its own: it reads
// one Inbox for each person in them, and nothing that opens a file waits for that.
import { appStore, keptDid } from "../../identity/did/did-alias";
import type { AppStore } from "../../apps/store/app-store";
import type { Role } from "../../../dashboard/src/lib/live-workers/model";
import { log } from "../../platform/log";
import type { Profile } from "../sharing/inbox";
import { MAX_UNSHARED_BYTES, UNSHARED_APPS } from "../../../../packages/protocol/src/cloud-headers";

/** The answer goes out by then, without the people not read yet. */
const ANSWER_MS = 2_000;
/** The most people read for one answer: each file's first, then each one's second, and so on. */
const MAX_READ = 200;

/** One of a shared file's people as Alto last saw them: a name (else their handle), a picture and their role. Never an email or an id. */
interface FilePerson {
  name: string;
  image?: string;
  role: Role;
  /** The person asking. */
  you?: true;
}

function unshared(headers: Headers): Set<string> | undefined {
  const raw = headers.get(UNSHARED_APPS);
  if (!raw || raw.length > MAX_UNSHARED_BYTES) return;
  try {
    const ids: unknown = JSON.parse(raw);
    if (Array.isArray(ids) && ids.every((id) => typeof id === "string")) return new Set(ids);
  } catch {
    return;
  }
}

/** Each shared file's people, its owner first, by the file's id: the ones read in time, of `peopleCount`. A file with none read isn't in it. */
export async function filePeople(exports: any, user: string, headers: Headers): Promise<Record<string, { people: FilePerson[]; peopleCount: number }>> {
  const began = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ANSWER_MS)));
  const inTime = <T>(answer: Promise<T>): Promise<T | undefined> => Promise.race([answer, over]);
  try {
    const noted = (await inTime(exports.Inbox.getByName(user).apps() as Promise<string[]>)) ?? [];
    const skip = unshared(headers);
    const apps = skip ? noted.filter((did) => !skip.has(did)) : noted;
    const lists = await Promise.all(apps.map((kept) => inTime((appStore(exports, keptDid(kept)).filePeopleOf(user) as Promise<ReturnType<AppStore["filePeopleOf"]>>).catch(() => []))));
    const shared = lists.flatMap((files) => files ?? []);
    const ids = new Set<string>();
    const most = Math.max(0, ...shared.map((f) => f.people.length));
    for (let at = 0; at < most && ids.size < MAX_READ; at++) for (const f of shared) if (f.people[at] && ids.size < MAX_READ) ids.add(f.people[at].id);
    // null: Alto has no profile of them. Not there: not read in time.
    const seen = new Map<string, Profile | null>();
    await Promise.all(
      [...ids].map(async (id) => {
        const p = await inTime((exports.Inbox.getByName(id).profile() as Promise<Profile | null>).catch(() => null));
        if (p !== undefined) seen.set(id, p);
      }),
    );
    const nameless = [...seen].filter(([, p]) => !p?.name).map(([id]) => id);
    const handles: Record<string, string> | undefined = nameless.length ? await inTime((exports.Directory.getByName("all").handlesOf(nameless) as Promise<Record<string, string>>).catch(() => ({}))) : {};
    if (!handles) for (const id of nameless) seen.delete(id);
    const out: Awaited<ReturnType<typeof filePeople>> = {};
    for (const f of shared) {
      const people = f.people.flatMap(({ id, role }) => {
        const p = seen.get(id);
        if (p === undefined) return [];
        return [{ name: p?.name ?? (handles?.[id] ? `@${handles[id]}` : "Someone"), role, ...(p?.image ? { image: p.image } : {}), ...(id === user ? { you: true as const } : {}) }];
      });
      if (people.length) out[f.id] = { people, peopleCount: f.peopleCount };
    }
    log("file-people", { ms: Date.now() - began, noted: noted.length, apps: apps.length, matched: lists.filter((l) => l?.length).length, late: lists.filter((l) => !l).length, files: shared.length, people: ids.size, read: seen.size });
    return out;
  } finally {
    clearTimeout(timer);
  }
}
