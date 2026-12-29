// A copy of assistant-ui/board packages/cli/src/dates.ts at f361c8d0b25938bc2726bf98ccf9bdd89d774b7c: change it there, then pnpm -C packages/cli sync:board.
/**
 * Named dates (AUI-565): a day its owner names once in their workspace ("Back from the trip" on 2027-02-16) that snoozes
 * and waits on their boards follow. A wait follows one by its name (a time.wait's `date`); when the date moves, the
 * CLI (or the page) tells each board (its `dates.move` command), which moves every open wait that follows it and asks
 * each task's agent to check it still holds. A board never reads the workspace: the CLI reads the date here. Where the
 * workspace has its own `dates.set` and `dates.remove` (a workspace in the Alto cloud, AUI-1140), it tells its boards
 * in the cloud itself, and the CLI tells only the ones it couldn't reach.
 *
 *   board dates [list]                       the named dates
 *   board dates set <name> <YYYY-MM-DD> [--why <text>]
 *                                            a new one, or one moved: what follows it on your boards moves with it
 *   board dates remove <name>                gone: what followed it keeps its time as a plain date
 *   board snooze <KEY> --until <name>        (and step add|edit … --until <name>): the board's own command, sent with
 *                                            the date's time and `--date <name>` (withNamedDates)
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";

/** One named date as the workspace keeps it (apps/board/src/actor/workspace.ts NamedDate). */
export type NamedDate = { name: string; date: string; why?: string; setAt: number };
/** What a board answers to dates.move: each wait that moved, by task and step. */
export type Moved = { key: string; step: string; from: string; until: string | null; day?: string; was?: string };

/** The start of a named date's day where this machine is (its time zone): a snooze until then wakes as the day begins. */
export function startOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** A named date by its name, in any case; `@` before it is only a mark that it is one. */
export const findDate = (dates: readonly NamedDate[], name: string): NamedDate | undefined => {
  const want = name.replace(/^@/, "").trim().replace(/\s+/g, " ").toLowerCase();
  return dates.find((d) => d.name.toLowerCase() === want);
};

/** "Back from the trip (2027-02-16: an estimate)", for lists and refusals. */
const dateLine = (d: NamedDate) => `${d.name} (${d.date}${d.why ? `: ${d.why}` : ""})`;

/** The named dates, one a line, or how to add one. */
export function datesText(dates: readonly NamedDate[]): string {
  if (!dates.length) return `No named dates yet. Add one: ${cmd("dates")} set 'Back from the trip' 2027-02-16 [--why '<what it is>']`;
  return [`Named dates (${dates.length}):`, ...dates.map((d) => `  ${d.date}  ${d.name}${d.why ? `  (${d.why})` : ""}`)].join("\n");
}

/** The refusal for a name that is no named date: the names there are. */
const unknownDate = (name: string, dates: readonly NamedDate[]) =>
  new Usage(`No named date "${name.replace(/^@/, "")}". ${dates.length ? `Named dates: ${dates.map(dateLine).join("; ")}.` : "There are none yet."} Add one: ${cmd("dates")} set '<name>' <YYYY-MM-DD>`);

/** The commands whose `--until` may name a date: the board's snooze, and a time step's add or edit. */
const takesNamedDate = (argv: readonly string[]) => argv[0] === "snooze" || (argv[0] === "step" && (argv[1] === "add" || argv[1] === "edit"));

/**
 * The command as the board takes it: `--until <name>` (or `@<name>`) a named date's time, with `--date <name>`. A time
 * (an ISO one, as the board takes it), `none`, or a command that takes no date is left as it is: the plain path never reads
 * the workspace. A name that is no named date is refused with the names there are.
 */
/**
 * A time as the board reads one (apps/board cli-commands.ts ISO_TIME): `new Date` would take a name like "Sprint 12" for
 * one too.
 */
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-](\d{2}):?(\d{2}))?)?$/i;

export async function withNamedDates(argv: string[], load: () => Promise<NamedDate[]>): Promise<string[]> {
  if (!takesNamedDate(argv)) return argv;
  const at = argv.findIndex((a, i) => (a === "--until" && i + 1 < argv.length) || a.startsWith("--until="));
  if (at < 0) return argv;
  const eq = argv[at]!.startsWith("--until=");
  const value = eq ? argv[at]!.slice("--until=".length) : argv[at + 1]!;
  const named = value.startsWith("@");
  if (!named && (value.trim().toLowerCase() === "none" || ISO_TIME.test(value.trim()))) return argv;
  const dates = await load();
  const d = findDate(dates, value);
  if (!d) throw unknownDate(value, dates);
  const time = startOf(d.date).toISOString();
  const out = [...argv];
  out.splice(at, eq ? 1 : 2, "--until", time);
  return [...out, "--date", d.name];
}
