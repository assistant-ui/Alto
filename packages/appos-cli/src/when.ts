// A copy of assistant-ui/board packages/cli/src/when.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * A time as the CLI prints it for people and agents (AUI-653): the reader's own time with the zone's short name,
 * "2026-12-02 14:57 PST" (or "… GMT+1" where the zone has no short name). Never a bare time: one printed in UTC with
 * no mark was read as local and written down eight hours off. `--json` output keeps the ISO time (with its Z).
 *
 * `tz`: the zone to print in, for a board that runs the command for a CLI elsewhere (the zone that CLI sent with it);
 * left out, or no zone this runtime knows, it is the zone of the machine this runs on.
 */
const formats = new Map<string, Intl.DateTimeFormat>();
function formatIn(tz: string | undefined): Intl.DateTimeFormat {
  const known = formats.get(tz ?? "");
  if (known) return known;
  let made: Intl.DateTimeFormat;
  try {
    made = new Intl.DateTimeFormat("en-US", { ...(tz && { timeZone: tz }), hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
  } catch {
    return formatIn(undefined);
  }
  if (formats.size < 100) formats.set(tz ?? "", made);
  return made;
}

function parts(at: string | number, tz: string | undefined): Record<string, string> | undefined {
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return undefined;
  return Object.fromEntries(formatIn(tz).formatToParts(d).map((p) => [p.type, p.value]));
}

/** "2026-12-02 14:57 PST" from an ISO time or epoch milliseconds; a time that doesn't parse is printed as it came. */
export function when(at: string | number, tz?: string): string {
  const p = parts(at, tz);
  return p ? `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.timeZoneName}` : String(at).slice(0, 16).replace("T", " ");
}

/** "14:57 PST": the time alone, where the day is plain. */
export function clock(at: string | number, tz?: string): string {
  const p = parts(at, tz);
  return p ? `${p.hour}:${p.minute} ${p.timeZoneName}` : String(at);
}
