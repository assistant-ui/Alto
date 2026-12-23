// Who is in each of a person's shared files (ShellEntry GET /actors/people), for Browse alone. A call of its own: it reads
// one Inbox for each person in them, and nothing that opens a file waits for that.
import { appStore, keptDid } from "./did-alias";
import type { AppStore } from "./app-store";
import type { Role } from "../dashboard/src/lib/live-workers/model";
import { log, type Profile } from "./worker";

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

/** Each shared file's people, its owner first, by the file's id: the ones read in time, of `peopleCount`. A file with none read isn't in it. */
export async function filePeople(exports: any, user: string): Promise<Record<string, { people: FilePerson[]; peopleCount: number }>> {
  const began = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<undefined>((done) => (timer = setTimeout(() => done(undefined), ANSWER_MS)));
  const inTime = <T>(answer: Promise<T>): Promise<T | undefined> => Promise.race([answer, over]);
  try {
    const apps: string[] = (await inTime(exports.Inbox.getByName(user).apps() as Promise<string[]>)) ?? [];
    const lists = await Promise.all(apps.map((kept) => inTime((appStore(exports, keptDid(kept)).liveWorkersOf(user) as Promise<ReturnType<AppStore["liveWorkersOf"]>>).catch(() => []))));
    const shared = lists.flatMap((files) => files ?? []).flatMap(({ id, people, peopleCount }) => (people ? [{ id, people, peopleCount: peopleCount ?? people.length }] : []));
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
    log("file-people", { ms: Date.now() - began, apps: apps.length, late: lists.filter((l) => !l).length, files: shared.length, people: ids.size, read: seen.size });
    return out;
  } finally {
    clearTimeout(timer);
  }
}
