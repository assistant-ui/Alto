/** The boards attached on this machine and a client for each. A key's prefix picks its board. */
import { cmd } from "./edition.ts";
import { BoardClient, type Identity } from "./client.ts";
import { boards, type BoardEntry } from "./config.ts";
import { Usage } from "./args.ts";
import { identityOf } from "./identity.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";

export type Attached = { prefix: string; entry: BoardEntry; client: BoardClient };

/**
 * A URL to compare by: without a slash at its end (a workspace links a board without one, boards.json may have one),
 * and with one address for the Alto site. The site has two, https://alto-os.com and an older one, with the same files
 * at both (site.ts has them too, but the Board CLI copies this module without it). No other host is the site.
 */
const plainUrl = (url: string) => url.replace(/\/+$/, "").replace(/^https:\/\/appos\.assistant-ui\.workers\.dev\//, "https://alto-os.com/");

/** Whether two URLs name the same board, or the same file of another app. */
export const sameBoardUrl = (a: string, b: string) => plainUrl(a) === plainUrl(b);

export function attached(identity: Identity = identityOf()): Attached[] {
  return Object.entries(boards()).map(([prefix, entry]) => ({ prefix, entry, client: new BoardClient(entry, identity) }));
}

/**
 * A board as the CLI prints it (AUI-453): its prefix and name, never its CLI URL, which is long (`--json` carries it).
 * Its address isn't shown either: reading it fresh takes the host, and a kept one goes stale with a rename. A board on
 * this machine shows its loopback URL, which is short and says which server it is.
 */
export const boardLine = (prefix: string, entry: BoardEntry) => `${prefix}  ${entry.name}${entry.dev !== undefined ? `  ${entry.url}  (local, as ${entry.dev})` : ""}`;

/** What a command for a board says when none is attached here. */
export const NONE = `No board is attached here. Run: ${cmd("attach <url>")}   (the URL is in the board's "Connect an agent" dialog, or a file's Share in Alto)`;

/** The board a command is for: `--board`, else the key's prefix, else the only one attached. */
export function boardFor(options: { key?: string; board?: string }, identity: Identity = identityOf()): Attached {
  const all = attached(identity);
  if (!all.length) throw new Usage(NONE);
  const wanted = options.board?.toUpperCase() ?? (options.key && TASK_KEY_PATTERN.test(options.key.toUpperCase()) ? options.key.toUpperCase().split("-")[0] : undefined);
  if (wanted) {
    const found = all.find((b) => b.prefix === wanted);
    if (!found) throw new Usage(`No attached board has the prefix ${wanted}. Attached: ${all.map((b) => b.prefix).join(", ")}.`);
    return found;
  }
  if (all.length === 1) return all[0]!;
  throw new Usage(severalAttached(all));
}

/** The boards a command is for: the one `--board` names, else every one attached. */
export const boardsFor = (board: string | undefined, identity: Identity = identityOf()): Attached[] => (board ? [boardFor({ board }, identity)] : attached(identity));

/** What a command for one board says when several are attached and none is named. */
export const severalAttached = (all: readonly Pick<Attached, "prefix">[]) =>
  `Several boards are attached (${all.map((b) => b.prefix).join(", ")}): name one with --board <PREFIX>. For new work, "${cmd("routing")}" says which board takes what.`;

/** A key as the board has it: `12` on the only board, `team-12` as `TEAM-12`. */
export const fullKey = (key: string, board: Attached) => (/^\d+$/.test(key) ? `${board.prefix}-${key}` : key.toUpperCase());
