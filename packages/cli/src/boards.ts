/** The inboxes attached on this machine and a client for each. A key's prefix picks its inbox. */
import { cmd } from "./edition.ts";
import { BoardClient, type Identity, type OnWait } from "./client.ts";
import { boards, type BoardEntry } from "./config.ts";
import { Usage } from "./args.ts";
import { identityOf } from "./identity.ts";
import { linkOf } from "./places.ts";
import { TASK_KEY_PATTERN } from "./protocol.ts";
import { DEFAULT_SITE, OLD_SITE } from "./site.ts";

export type Attached = { prefix: string; entry: BoardEntry; client: BoardClient };

/**
 * A URL to compare by: without a slash at its end (a workspace links an inbox without one, boards.json may have one),
 * and with one address for the Alto site. The site has two, https://alto-os.com and an older one, with the same files
 * at both. No other host is the site.
 */
const plainUrl = (url: string) => url.replace(/\/+$/, "").replace(`${OLD_SITE}/`, `${DEFAULT_SITE}/`);

/** Whether two URLs name the same inbox, or the same file of another app. */
export const sameBoardUrl = (a: string, b: string) => plainUrl(a) === plainUrl(b);

/** Whether two URLs are on one host: the Alto site's two addresses are one. */
export const sameHost = (a: string, b: string) => sameBoardUrl(`${new URL(a).origin}/-`, `${new URL(b).origin}/-`);

/** Whether an inbox is attached here. */
export const anyAttached = () => Object.keys(boards()).length > 0;

export function attached(onWait: OnWait, identity: Identity = identityOf()): Attached[] {
  return Object.entries(boards()).map(([prefix, entry]) => ({ prefix, entry, client: new BoardClient(entry, onWait, identity) }));
}

/**
 * An inbox as the CLI prints it (AUI-453): its prefix and name, never its CLI URL, which is long (`--json` carries it).
 * Its address isn't shown either: reading it fresh takes the host, and a kept one goes stale with a rename. An inbox on
 * this machine shows its loopback URL, which is short and says which server it is.
 */
export const boardLine = (prefix: string, entry: BoardEntry) => `${prefix}  ${entry.name}${entry.dev !== undefined ? `  ${entry.url}  (local, as ${entry.dev})` : ""}`;

/** What a command for an inbox says when none is attached here. */
export const NONE = `No inbox is attached here. Run: ${cmd("attach <url>")}   (the URL is in the inbox's "Connect an agent" dialog, or a file's Share in Alto)`;

/** The inbox a command is for: `--board`, else the key's prefix, else the only one attached. */
export function boardFor(onWait: OnWait, options: { key?: string; board?: string }, identity: Identity = identityOf()): Attached {
  const all = attached(onWait, identity);
  if (!all.length) throw new Usage(NONE);
  const wanted = options.board?.toUpperCase() ?? (options.key && TASK_KEY_PATTERN.test(options.key.toUpperCase()) ? options.key.toUpperCase().split("-")[0] : undefined);
  if (wanted) {
    const found = all.find((b) => b.prefix === wanted);
    const link = found && linkOf(found.prefix, found.entry.url);
    if (link && link.is !== "one") throw new Usage(link.why);
    if (!found) throw new Usage(`No attached inbox has the prefix ${wanted}. Attached: ${all.map((b) => b.prefix).join(", ")}.`);
    return found;
  }
  if (all.length === 1) return all[0]!;
  throw new Usage(severalAttached(all));
}

/** The inboxes a command is for: the one `--board` names, else every one attached. */
export const boardsFor = (onWait: OnWait, board: string | undefined, identity: Identity = identityOf()): Attached[] => (board ? [boardFor(onWait, { board }, identity)] : attached(onWait, identity));

/** What a command for one inbox says when several are attached and none is named. */
export const severalAttached = (all: readonly Pick<Attached, "prefix">[]) =>
  `Several inboxes are attached (${all.map((b) => b.prefix).join(", ")}): name one with --board <PREFIX>. For new work, "${cmd("routing")}" says which inbox takes what.`;

/** A key as the inbox has it: `12` on the only inbox, `team-12` as `TEAM-12`. */
export const fullKey = (key: string, board: Attached) => (/^\d+$/.test(key) ? `${board.prefix}-${key}` : key.toUpperCase());
