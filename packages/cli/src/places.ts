// A copy of assistant-ui/board packages/cli/src/places.ts at c442be0a99902fc99c0036ee57d8b20bfbf16e50: change it there, then pnpm -C packages/cli sync:board.
/**
 * The places a command that finds one thing by its id asks (`board attachment get`, `board redact`): `--board INBOX`
 * the workspace alone, `--board <PREFIX>` that board alone, nothing the workspace first and then every attached board.
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";
import { NONE, type Attached } from "./boards.ts";
import { INBOX_LANE } from "./inbox.ts";

export const NO_WORKSPACE = `No workspace of yours is attached here. Run: ${cmd("workspace")} attach <url>   (its URL, from the Board page's Your workspace)`;

/** The places to ask, in order, for `--board` (or none): the workspace as `own`, each board as `asBoard` makes it. */
export function placesFor<P>(wanted: string | undefined, boards: Attached[], own: P | undefined, asBoard: (board: Attached) => P): P[] {
  const upper = wanted?.toUpperCase();
  if (upper === INBOX_LANE) {
    if (!own) throw new Usage(NO_WORKSPACE);
    return [own];
  }
  if (upper) {
    const found = boards.find((b) => b.prefix === upper);
    if (!found) throw new Usage(`No attached board has the prefix ${upper}. Attached: ${[...boards.map((b) => b.prefix), ...(own ? [`${INBOX_LANE} (your workspace)`] : [])].join(", ") || "none"}.`);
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
export async function firstPlace<P, T>(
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
