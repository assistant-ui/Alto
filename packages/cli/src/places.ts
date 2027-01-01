/**
 * The places a command that takes one thing by its id asks: `--board TRIAGE` the workspace alone, `--board <PREFIX>`
 * that inbox alone (attached here, else linked in the workspace). With neither, `alto inbox attachment get` looks in the
 * workspace, then the inboxes attached here, then the others the workspace links; `alto inbox redact` refuses.
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";
import { SignedOut } from "./auth.ts";
import { NONE, attached, sameBoardUrl, type Attached } from "./boards.ts";
import { Refused, refusedByCaller, type OnWait } from "./client.ts";
import { identityOf } from "./identity.ts";
import { causeMessage } from "./printable.ts";
import { keptOfRoot, namesRoot } from "./mcp/app.ts";
import { INBOX, isTriage } from "./text.ts";
import { TRIAGE_LANE, personalTriage } from "./triage.ts";
import { isUpdateRequired } from "./update.ts";

export const NO_WORKSPACE = `No workspace of yours is attached here. Run: ${cmd("workspace")} attach <url>   (its URL, from the Inbox page's Your workspace)`;

/**
 * Whether `--board <name>` names the workspace: TRIAGE, INBOX, or another name its server gives it (`alto/root`), unless an
 * inbox has that prefix: one of `prefixes`, or one the workspace links. Its names and links are read as last kept, so a
 * stream starts while it is away.
 */
export function namesWorkspace(name: string, prefixes: readonly string[]): boolean {
  const workspace = personalTriage();
  const kept = workspace ? keptOfRoot(`${workspace.url.replace(/\/+$/, "")}/mcp`) : { names: [], files: [] };
  return namesRoot(name, ["TRIAGE", INBOX, ...kept.names], [...prefixes, ...kept.files]);
}

/** The places to ask, in order, for `--board` (or none): the workspace as `own`, each inbox as `asBoard` makes it. */
function placesFor<P>(wanted: string | undefined, boards: Attached[], own: P | undefined, asBoard: (board: Attached) => P): P[] {
  const upper = wanted?.toUpperCase();
  if (upper && namesWorkspace(upper, boards.map((b) => b.prefix))) {
    if (!own) throw new Usage(NO_WORKSPACE);
    return [own];
  }
  if (upper) {
    const found = boards.find((b) => b.prefix === upper);
    if (!found) throw new Usage(`No attached inbox has the prefix ${upper}. Attached: ${[...boards.map((b) => b.prefix), ...(own ? ["TRIAGE (your workspace)"] : [])].join(", ") || "none"}.`);
    return [asBoard(found)];
  }
  if (!own && !boards.length) throw new Usage(NONE);
  return [...(own ? [own] : []), ...boards.map(asBoard)];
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

/** The places to ask before the workspace's links: the one `wanted` names, else the workspace and every inbox attached here. */
export async function placesNamed<P>(onWait: OnWait, wanted: string | undefined, own: P | undefined, asBoard: (board: Attached) => P, linked: Linked, boards = attached(onWait, identityOf())): Promise<P[]> {
  const prefix = wanted?.toUpperCase();
  // A prefix attached here already names one destination, even when the workspace is down. Any other may be an inbox the
  // workspace links now, which comes before the workspace itself.
  const more = prefix && own && !boards.some((b) => b.prefix === prefix) ? await linked(prefix) : [];
  // An inbox says its own prefix: one that says TRIAGE or INBOX never stands in for the workspace, nor is it picked unsaid.
  if (prefix && isTriage(prefix) && [...boards, ...more].some((b) => b.prefix === prefix)) throw new Usage(`${prefix} names your workspace, and an inbox of yours has it as its prefix too. For your workspace: --board workspace. Nothing was sent.`);
  return placesFor(prefix, [...boards, ...more], own, asBoard);
}

/**
 * The first place that has it, or where it isn't (`missing`) and who couldn't be asked (`failed`).
 * If every lookup failed, throw the original error for one place or combine the failures.
 */
export async function findPlace<P extends { prefix: string }, T>(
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
  const places = await placesNamed(onWait, wanted, own, asBoard, linked, boards);
  // Discovery can fail. What is found in the workspace or here does not depend on it.
  const searchLinks = !wanted && !!own;
  const r = await firstPlace(places, ask, notThere, searchLinks ? () => true : alone);
  if (r.found) return r;
  if (searchLinks) {
    const links = await linked().catch((error: unknown) => {
      if (!r.failed.length) throw error;
      // A sign-in or update request from discovery comes after those from the lookups.
      if (needsAction(error)) throw combinedFailure([...r.failed, { place: own, error }]);
      if (!r.failed.some((f) => f.place === own)) r.failed.push({ place: own, error: new Error(`it couldn't list its inboxes: ${said(error)}`) });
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

type Failure = { place: { prefix: string }; error: unknown };

export function said(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const { cause, message } = error;
  const why = cause instanceof Error && causeMessage(cause);
  return why ? `${message}: ${why}` : message;
}

export const placeName = ({ prefix }: { prefix: string }) => (prefix === TRIAGE_LANE ? "your workspace" : prefix);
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
