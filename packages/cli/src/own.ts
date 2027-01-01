/**
 * Whether an inbox is the person's own. Where no device is paired, only such an inbox is taken at its word about what its
 * owner wrote or approved; any other's is unverified until a paired device signs it (checksFor).
 *
 * An inbox can say anything of itself, so its host says whose it is, in its list of the person's files, which names their
 * role in each (many owners share the Alto site). Only one host is asked: the one the person's workspace is on, or the
 * Alto site for someone with no workspace. The file must run Inbox's own app too: another app's could say anything as an
 * inbox, on any host. An inbox on this machine is the person's. A host that never answered: no.
 */
import { join } from "node:path";
import { BOARD_APP, hostOf, isLoopback } from "./auth.ts";
import { sameBoardUrl, sameHost } from "./boards.ts";
import { configDir, readJson, writeJson, type BoardEntry } from "./config.ts";
import { DEFAULT_SITE, siteOf } from "./site.ts";
import { personalTriage } from "./triage.ts";
import { checking } from "./trust.ts";
import { actorsBeside, sameInbox } from "./workspace.ts";

const runsInbox = (url: string) => url.includes(`/app/${encodeURIComponent(BOARD_APP)}/actor/`);
/** Whether `url` is a file of Inbox's own app on the Alto site (or ALTO_SITE's), whose word on whose it is holds. */
export const onSite = (url: string) => runsInbox(url) && (sameHost(url, DEFAULT_SITE) || hostOf(url) === hostOf(siteOf()));

/** How long a host's answer is kept: a yes for an hour, a no for five minutes. */
const KEPT_MS = { yes: 60 * 60_000, no: 5 * 60_000 };
const keptFile = () => join(configDir(), "own-inboxes.json");

/** Whether the host lists the file at `entry` as one the person owns. */
async function owns(entry: BoardEntry): Promise<boolean> {
  const kept = readJson<Record<string, { at: number; own: boolean }>>(keptFile(), {})[entry.url];
  if (kept && Date.now() - kept.at < (kept.own ? KEPT_MS.yes : KEPT_MS.no)) return kept.own;
  const actors = await actorsBeside(entry).catch(() => undefined);
  if (!actors) return kept?.own ?? false;
  const own = actors.some((a) => a.role === "owner" && sameInbox(a.url, entry.url));
  try {
    writeJson(keptFile(), { ...readJson<Record<string, unknown>>(keptFile(), {}), [entry.url]: { at: Date.now(), own } });
  } catch {
    // Not kept: asked again next time.
  }
  return own;
}

/** Whether `entry` is the person's own inbox, or their workspace. */
async function isOwn(entry: BoardEntry): Promise<boolean> {
  if (isLoopback(entry.url)) return true;
  const workspace = personalTriage();
  if (workspace && sameBoardUrl(workspace.url, entry.url)) return true;
  return (workspace ? sameHost(workspace.url, entry.url) && runsInbox(entry.url) : onSite(entry.url)) && owns(entry);
}

/** Whether what `entry` says its owner wrote is checked: always once a device is paired here, else unless it is their own. */
export const checksFor = async (entry: BoardEntry | undefined): Promise<boolean> => checking() || !entry || !(await isOwn(entry));
