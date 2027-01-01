/**
 * The places a command that takes one thing by its id asks: `--board TRIAGE` the workspace alone, `--board <PREFIX>`
 * that inbox alone (attached here or linked in the workspace), `--board <address>` the one at that URL. With none,
 * `alto inbox attachment get` looks in the workspace, then the inboxes attached here, then the others the workspace
 * links; `alto inbox redact` refuses.
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";
import { SignedOut } from "./auth.ts";
import { NONE, attached, sameBoardUrl, type Attached } from "./boards.ts";
import { Refused, refusedByCaller, type Identity, type OnWait } from "./client.ts";
import { keepJson, readJson, type BoardEntry } from "./config.ts";
import { identityOf } from "./identity.ts";
import { causeMessage } from "./printable.ts";
import { cacheFile, keptNames, namesRoot, type Files } from "./mcp/app.ts";
import { shellWord } from "./shell.ts";
import { INBOX } from "./text.ts";
import { personalTriage } from "./triage.ts";
import { isUpdateRequired } from "./update.ts";
import { WorkspaceClient, sameInbox, type WorkspaceInfo } from "./workspace.ts";

export const NO_WORKSPACE = `No workspace of yours is attached here. Run: ${cmd("workspace")} attach <url>   (its URL, from the Inbox page's Your workspace)`;

const endpointOf = (workspace: BoardEntry) => `${workspace.url.replace(/\/+$/, "")}/mcp`;

/**
 * What the workspace links, in one place: kept here with when it said so (`at`), and asked for by readLinks alone. Only a
 * list it gave whole is kept: a refusal, or an answer that makes no sense, says nothing of its inboxes, and the last list
 * stands beside the reason (Files). `whole`: an empty list without it is an older CLI's, which kept one for a refusal too.
 */
type KeptLinks = { at?: number; files?: NonNullable<Files["list"]>; whole?: boolean };
const linksFile = (workspace: BoardEntry) => cacheFile(`${endpointOf(workspace)}#files`);
/** Why the workspace gave no links when it was last asked in this process. */
let refused: unknown;
/** Links that couldn't be kept (`file`: where), as this process heard them: they count until newer ones are there. */
let unkept: (KeptLinks & { file: string; heard: number }) | undefined;
/** How long those are gone by: no other command of this machine brings them up to date. */
const UNKEPT_MS = 60_000;
/** The links as last kept, however old, and why there are none newer; nothing is asked. */
function links(): Files & { at: number } {
  const workspace = personalTriage();
  const file = workspace && linksFile(workspace);
  const kept: KeptLinks = file ? readJson(file, {}) : {};
  // Written while this machine's clock was ahead: old.
  if ((kept.at ?? 0) > Date.now()) kept.at = 0;
  if (unkept && (unkept.file !== file || (kept.at ?? 0) > unkept.heard)) unkept = undefined;
  const { at, files, whole } = unkept ?? kept;
  return { ...((files?.length || whole) && { list: files }), at: at ?? 0, ...(refused !== undefined && { why: refused }) };
}
function saveLinks(workspace: BoardEntry, files: KeptLinks["files"], at: number): void {
  const file = linksFile(workspace);
  const said: KeptLinks = { at, files, whole: true };
  unkept = keepJson(file, said) ? undefined : { ...said, file, heard: Date.now() };
}

/** Keeps the links of a workspace's info, or says why they are none to go by: while it moves to another host, its list may be half there. */
export function keepLinks(workspace: BoardEntry, { boards, moved, importing }: WorkspaceInfo): string | undefined {
  if (moved || importing) return "it is moving to another host";
  if (!Array.isArray(boards) || !boards.every((l) => typeof l?.prefix === "string" && typeof l.url === "string" && URL.canParse(l.url))) return "its answer made no sense";
  saveLinks(workspace, boards.map((l) => ({ name: l.prefix, url: l.url })), Date.now());
}
/** The workspace's link of `prefix` changed here: it goes from those kept, and all are read again before a tool goes by them. */
export function forgetLink(prefix: string): void {
  const workspace = personalTriage();
  const { list } = links();
  if (workspace && list) saveLinks(workspace, list.filter((f) => f.name.toUpperCase() !== prefix), 0);
}

/** How long the workspace is given to say its links where nothing waits for it longer. */
export const LINKS_MS = 5000;
/**
 * The workspace's links, asked for where they aren't known, or were last heard `within` ms ago or longer. Within a time,
 * none counts as not heard: the first may be linked any moment. Never throws: `why` says what it answered instead.
 */
export async function readLinks({ within = Infinity, waitMs = LINKS_MS, onWait = "quiet", identity = identityOf() }: { within?: number; waitMs?: number; onWait?: OnWait; identity?: Identity } = {}): Promise<Files> {
  refused = undefined;
  const workspace = personalTriage();
  const { list, at } = links();
  const age = Date.now() - at;
  if (!workspace || (list && (within === Infinity ? !unkept || age < UNKEPT_MS : list.length && age < within))) return { list };
  // Its timer never keeps a command from ending.
  const signal = AbortSignal.timeout(waitMs);
  const late = new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("it didn't answer in time")), { once: true }));
  try {
    const info = await Promise.race([new WorkspaceClient(workspace, onWait, identity).workspaceInfo(signal), late]);
    const why = keepLinks(workspace, info);
    if (why) throw new Error(why);
  } catch (error) {
    refused = signal.aborted ? new Error("it didn't answer in time") : error instanceof Refused || needsAction(error) ? error : new Error(said(error));
  }
  return { ...links(), now: true };
}

/** What a command for an inbox says, and sends nothing, where nobody knows what the workspace links (`why`: readLinks). */
export const notKnown = (why: unknown): Error =>
  needsAction(why)
    ? (why as Error)
    : new Usage(
        why instanceof Refused && why.status === 404
          ? `What is attached here as your workspace is none, so it can't say which inboxes it links, and nothing was sent. Let it go: ${cmd("workspace")} detach. Then attach yours: ${cmd("workspace")} attach <url>   (its URL, from the Inbox page's Your workspace)`
          : `Your workspace didn't say which inboxes it links${why === undefined ? "" : ` (${said(why).replace(/\.$/, "")})`}, so nobody knows here which one you mean. Nothing was sent. Try again when it answers (${cmd("workspace")} asks it), or let it go: ${cmd("workspace")} detach.`,
      );

/** What is said, and nothing sent, where a prefix is one inbox attached here (`here`) and another the workspace links. */
export const twoInboxes = (prefix: string, here: string, linked: string): string =>
  `${prefix} is two inboxes: the one attached here (${new URL(here).host}) and the one your workspace links (${new URL(linked).host}):\n  attached: ${here}\n  linked:   ${linked}\nNothing was sent. Let the wrong one go: ${cmd("detach")} ${shellWord(prefix)} (the attached one), or ${cmd("workspace")} unlink ${shellWord(prefix)} (the linked one).`;
/** Why nothing may be sent by a prefix to the inbox attached here (`here`), by the workspace's links as last kept: it links another under it, or nothing is known of them. None: it means this one alone. */
export function clashOf(prefix: string, here: string): string | undefined {
  if (!personalTriage()) return undefined;
  const { list, why } = links();
  if (!list) return notKnown(why).message;
  const other = list.find((f) => f.name.toUpperCase() === prefix.toUpperCase() && !sameInbox(f.url, here));
  return other && twoInboxes(prefix, here, other.url);
}

/**
 * What names the workspace: these three always, so that no inbox gets what was meant for it where none is attached or its
 * server lists no names, and those its server gives it (`alto/root`), as last kept.
 */
const workspaceNames = (workspace: BoardEntry | undefined) => ["TRIAGE", INBOX, "WORKSPACE", ...(workspace ? keptNames(endpointOf(workspace)) : [])];

/** Whether `name` is one of the workspace's, whatever inboxes there are: no inbox is attached under one. */
export const isWorkspaceName = (name: string): boolean => namesRoot(name, workspaceNames(personalTriage()), []);

/**
 * Whether a stream's `--board <name>` is the workspace's lane: one of its names, unless an inbox has that prefix (one of
 * `prefixes`, or one the workspace links). Both are read as last kept, so a stream starts while the workspace is away.
 */
export function namesWorkspace(name: string, prefixes: readonly string[]): boolean {
  // With no link known, the workspace's own names are its own: no inbox can be attached or linked under one.
  return namesRoot(name, workspaceNames(personalTriage()), [...prefixes, ...(links().list ?? []).map((f) => f.name)]);
}

/**
 * Asks each place in turn and answers the first one's answer. A place where it isn't (`notThere`) is passed over and
 * named in `missing`; one that couldn't be asked goes in `failed`. Named alone (one place), a refusal that isn't
 * `alone`'s "not there" is that place's own and is thrown.
 */
async function firstPlace<P, T>(
  places: P[],
  ask: (place: P) => Promise<T>,
  notThere: (error: unknown) => boolean,
  alone: (error: unknown) => boolean = notThere,
): Promise<{ found: { place: P; value: T } } | { found?: undefined; missing: P[]; failed: { place: P; error: unknown }[] }> {
  const missing: P[] = [];
  const failed: { place: P; error: unknown }[] = [];
  for (const place of places) {
    try {
      return { found: { place, value: await ask(place) } };
    } catch (error) {
      if (places.length === 1 && !alone(error)) throw error;
      if (notThere(error)) missing.push(place);
      else failed.push({ place, error });
    }
  }
  return { missing, failed };
}

/** The inboxes the workspace links, as clients (mcp/board-app.ts linkedInboxes); the one of `prefix` alone, when given. */
export type Linked = (prefix?: string) => Promise<Attached[]>;
type Asked<P, T> = Awaited<ReturnType<typeof firstPlace<P, T>>>;

/** The places to ask, and why the workspace couldn't say what it links, where that was let go (`unlisted`): another inbox of the name may be there. */
type Named<P> = { places: P[]; unlisted?: unknown };
const ADDRESS = /^https?:\/\//i;

/**
 * The places to ask before the workspace's links: every one (the workspace as `own`, each inbox attached here as `asBoard`
 * makes it), or the one `wanted` means. A name can mean the workspace, by any of its names and also where none is attached
 * here, and any inbox of that prefix, attached here or linked. An inbox says its own prefix, so a name that can mean
 * several is refused, with the address of each, which no inbox can take. `strict`: so is any name while the workspace
 * can't say what it links.
 */
export async function placesNamed<P>(onWait: OnWait, wanted: string | undefined, own: P | undefined, asBoard: (board: Attached) => P, linked: Linked, { boards = attached(onWait, identityOf()), strict = false }: { boards?: Attached[]; strict?: boolean } = {}): Promise<Named<P>> {
  if (!wanted) {
    if (!own && !boards.length) throw new Usage(NONE);
    return { places: [...(own ? [own] : []), ...boards.map(asBoard)] };
  }
  const workspace = own && personalTriage();
  const line = (what: string, url: string) => `  ${what} (${new URL(url).host}): --board ${shellWord(url)}`;
  const inbox = (b: Attached) => line(`the inbox ${b.prefix}`, b.entry.url);
  if (ADDRESS.test(wanted)) {
    if (workspace && sameBoardUrl(workspace.url, wanted)) return { places: [own!] };
    const at = (b: Attached) => sameBoardUrl(b.entry.url, wanted);
    const found = boards.find(at) ?? (workspace && (await linked()).find(at));
    if (!found) throw new Usage(`No inbox of yours is at ${wanted}. Nothing was sent.`);
    return { places: [asBoard(found)] };
  }
  const prefix = wanted.toUpperCase();
  const inboxes = boards.filter((b) => b.prefix === prefix);
  let unlisted: unknown;
  if (workspace) {
    try {
      for (const b of await linked(prefix)) if (!inboxes.some((here) => sameBoardUrl(here.entry.url, b.entry.url))) inboxes.push(b);
    } catch (error) {
      // An inbox attached here, or the workspace by name, is found without the links: only `strict` needs them then.
      if (strict ? needsAction(error) : !inboxes.length && !namesRoot(prefix, workspaceNames(workspace), [])) throw error;
      if (strict) throw new Usage([`${prefix} may mean more than one place: your workspace couldn't say which inboxes it links (${said(error)}). Nothing was sent. Name the one you mean by its address:`, line("your workspace", workspace.url), ...inboxes.map(inbox)].join("\n"));
      unlisted = error;
    }
  }
  // Read after the links, which brings the workspace's names up to date.
  const named = namesRoot(prefix, workspaceNames(workspace), []);
  if (Number(!!named) + inboxes.length > 1) throw new Usage([`${prefix} can mean more than one place. Nothing was sent. Name the one you mean by its address:`, ...(named && workspace ? [line("your workspace", workspace.url)] : []), ...inboxes.map(inbox)].join("\n"));
  if (named && !own) throw new Usage(NO_WORKSPACE);
  if (named) return { places: [own!], unlisted };
  if (inboxes.length) return { places: [asBoard(inboxes[0]!)], unlisted };
  throw new Usage(`No attached inbox has the prefix ${prefix}. Attached: ${[...boards.map((b) => b.prefix), ...(own ? ["TRIAGE (your workspace)"] : [])].join(", ") || "none"}.`);
}

/**
 * The first place that has it, or where it isn't (`missing`) and who couldn't be asked (`failed`).
 * If every lookup failed, throw the original error for one place or combine the failures.
 */
export async function findPlace<P extends { prefix: string; workspace?: true }, T>(
  onWait: OnWait,
  wanted: string | undefined,
  own: P | undefined,
  asBoard: (board: Attached) => P,
  linked: Linked,
  ask: (place: P) => Promise<T>,
  notThere: (error: unknown) => boolean,
  alone: (error: unknown) => boolean = notThere,
): Promise<Asked<P, T>> {
  const boards = attached(onWait, identityOf());
  const { places, unlisted } = await placesNamed(onWait, wanted, own, asBoard, linked, { boards });
  // Discovery can fail. What is found in the workspace or here does not depend on it.
  const searchLinks = !wanted && !!own;
  const r = await firstPlace(places, ask, notThere, searchLinks ? () => true : alone);
  if (r.found) return r;
  if (unlisted !== undefined) r.failed.push(unlistedBy(own!, unlisted));
  if (searchLinks) {
    const links = await linked().catch((error: unknown) => {
      if (!r.failed.length) throw error;
      // A sign-in or update request from discovery comes after those from the lookups.
      if (needsAction(error)) throw combinedFailure([...r.failed, { place: own, error }]);
      if (!r.failed.some((f) => f.place === own)) r.failed.push(unlistedBy(own, error));
      return [];
    });
    const others = links.filter((b) => !boards.some((here) => sameBoardUrl(here.entry.url, b.entry.url)));
    const more = await firstPlace(others.map(asBoard), ask, notThere, () => true);
    if (more.found) return more;
    r.missing.push(...more.missing);
    r.failed.push(...more.failed);
  }
  if (!r.missing.length) {
    if (r.failed.length === 1) throw r.failed[0]!.error;
    throw combinedFailure(r.failed);
  }
  return r;
}

/** The workspace, which couldn't say what it links: a sign-in or update request as it is. */
const unlistedBy = <P>(place: P, error: unknown) => ({ place, error: needsAction(error) ? error : new Error(`it couldn't list its inboxes: ${said(error)}`) });
type Failure = { place: { prefix: string; workspace?: true }; error: unknown };

export function said(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { cause, message } = error;
  const why = cause instanceof Error && causeMessage(cause);
  return why ? `${message}: ${why}` : message;
}

export const placeName = ({ prefix, workspace }: { prefix: string; workspace?: true }) => (workspace ? "your workspace" : prefix);
/** The places that couldn't be asked, each with why. */
export const failures = (failed: Failure[]) => failed.map(({ place, error }) => `${placeName(place)} couldn't be asked (${said(error)})`).join("; ");

const needsAction = (error: unknown) => error instanceof SignedOut || isUpdateRequired(error);

/** Keep the first sign-in or update request intact, even when another place reported the file missing. */
export function combinedFailure(failed: Failure[], message = failures(failed)) {
  const refusal = failed.find(({ error }) => needsAction(error));
  if (refusal) return refusal.error;
  const first = failed[0]?.error;
  const allRefused = failed.every(
    ({ error }) => error instanceof Refused && refusedByCaller(error),
  );
  if (allRefused && first instanceof Refused) {
    return new Refused({ code: first.code, status: first.status, message });
  }
  return new Error(message);
}
