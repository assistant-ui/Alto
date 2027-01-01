/**
 * Named dates (AUI-565): a day its owner names once in their workspace ("Back from the trip" on 2027-02-16) that snoozes
 * and waits on their inboxes follow (`alto inbox dates`, the workspace's own commands). A wait follows one by its name (a
 * time.wait's `date`). An inbox never reads the workspace, so the CLI reads the date where a wait is given one:
 *
 *   alto inbox snooze <KEY> --until <name>        (and step add|edit … --until <name>): the inbox's own command, sent with
 *                                            the date's time and `--date <name>` (withNamedDates)
 */
import { cmd } from "./edition.ts";
import { Usage } from "./args.ts";

/** One named date as the workspace keeps it (apps/inbox/src/actor/workspace.ts NamedDate). */
export type NamedDate = { name: string; date: string; why?: string; setAt: number };
/** The start of a named date's day where this machine is (its time zone): a snooze until then wakes as the day begins. */
function startOf(date: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return new Date(y, m - 1, d);
}

/** A named date by its name, in any case; `@` before it is only a mark that it is one. */
const findDate = (dates: readonly NamedDate[], name: string): NamedDate | undefined => {
  const want = name.replace(/^@/, "").trim().replace(/\s+/g, " ").toLowerCase();
  return dates.find((d) => d.name.toLowerCase() === want);
};

/** "Back from the trip (2027-02-16: an estimate)", for lists and refusals. */
const dateLine = (d: NamedDate) => `${d.name} (${d.date}${d.why ? `: ${d.why}` : ""})`;

/** The refusal for a name that is no named date: the names there are. */
const unknownDate = (name: string, dates: readonly NamedDate[]) =>
  new Usage(`No named date "${name.replace(/^@/, "")}". ${dates.length ? `Named dates: ${dates.map(dateLine).join("; ")}.` : "There are none yet."} Add one: ${cmd("dates")} set '<name>' <YYYY-MM-DD>`);

/** The commands whose `--until` may name a date: the inbox's snooze, and a time step's add or edit. */
const takesNamedDate = (argv: readonly string[]) => argv[0] === "snooze" || (argv[0] === "step" && (argv[1] === "add" || argv[1] === "edit"));

/**
 * A time as the inbox reads one (apps/inbox cli-commands.ts ISO_TIME): `new Date` would take a name like "Sprint 12" for
 * one too.
 */
const ISO_TIME = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-](\d{2}):?(\d{2}))?)?$/i;

/**
 * The command as the inbox takes it: `--until <name>` (or `@<name>`) a named date's time, with `--date <name>`. A time
 * (an ISO one, as the inbox takes it), `none`, or a command that takes no date is left as it is: the plain path never reads
 * the workspace. A name that is no named date is refused with the names there are.
 */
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
