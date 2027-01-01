// The agenda: the next two weeks as a list, a heading for each day that has events.
import { cn } from "alto-ui/cn";
import { showMarks } from "alto-ui/hidden-marks";
import { ExternalLink, MapPin, Video } from "lucide-react";
import type { CalendarEvent } from "../backend/src/index";
import { agendaDays, daySpan, dayStart, endMs, eventKey, joinLink, startMs, type DayKey } from "./calendar";
import { clockRange, dayLabel, Dot, otherZone, titleOf } from "./parts";

export function Agenda({
  days,
  zone,
  today,
  now,
  events,
  hues,
  selected,
  empty,
  onSelect,
}: {
  days: DayKey[];
  zone: string;
  today: DayKey;
  now: number;
  events: CalendarEvent[];
  hues: Map<string, number>;
  selected: string | null;
  /** What to say where there is nothing. */
  empty: string;
  onSelect: (e: CalendarEvent) => void;
}) {
  const list = agendaDays(events, days, zone);
  if (!list.length)
    return <div className="flex h-full items-center justify-center px-6 text-center text-sm text-muted-foreground">{empty}</div>;
  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain border-t border-border pb-6">
      {list.map(({ day, events: dayEvents }) => {
        const noon = dayStart(day, zone) + 43_200_000;
        return (
          <section key={day} aria-label={dayLabel(noon, zone, { weekday: "long", month: "long", day: "numeric" })}>
            <h3 className="sticky top-0 z-10 flex items-baseline gap-2 border-b border-border bg-background/95 px-4 py-2 text-13 font-semibold backdrop-blur max-md:bg-background max-md:backdrop-blur-none">
              <span className={cn(day === today && "text-primary")}>{day === today ? "Today" : dayLabel(noon, zone, { weekday: "long" })}</span>
              <span className="font-normal text-muted-foreground">{dayLabel(noon, zone, { month: "short", day: "numeric" })}</span>
            </h3>
            <ul>
              {dayEvents.map((e) => {
                const s = startMs(e, zone);
                const en = endMs(e, zone);
                const past = en < now;
                const live = s <= now && now < en;
                const span = e.allDay ? daySpan(e, zone) : null;
                const other = otherZone(e, zone);
                return (
                  <li key={eventKey(e)} className="flex items-stretch border-b border-border/60">
                    <button
                      data-event={e.id}
                      onClick={() => onSelect(e)}
                      className={cn(
                        "flex min-w-0 flex-1 items-start gap-3 px-4 py-2.5 text-left text-sm transition-colors outline-none hover:bg-foreground/[0.03] focus-visible:bg-foreground/[0.05]",
                        e.link && "pr-1",
                        selected === eventKey(e) && "bg-foreground/[0.05]",
                        past && "text-muted-foreground",
                      )}
                    >
                      <div className="w-[7.5rem] shrink-0 pt-px text-13 text-muted-foreground tabular-nums">
                        {span ? (span.first === span.last ? "All day" : `All day · ${dayLabel(dayStart(span.last, zone) + 43_200_000, zone, { month: "short", day: "numeric" })}`) : <WrapAtDash text={clockRange(Math.max(s, dayStart(day, zone)), en, zone)} />}
                      </div>
                      <Dot hue={hues.get(e.calendar)} className="mt-1.5" />
                      <div className="min-w-0 flex-1">
                        <div className={cn("flex items-center gap-1.5 font-medium", e.response === "declined" && "line-through opacity-60")}>
                          <span className="truncate">{titleOf(e)}</span>
                          {live && <span className="shrink-0 rounded-full bg-rose-500/15 px-1.5 text-11 font-semibold text-rose-600 dark:text-rose-400">Now</span>}
                        </div>
                        {(e.location || joinLink(e) || other) && (
                          <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
                            {joinLink(e) && <Video className="size-3 shrink-0" />}
                            {e.location && (
                              <span className="flex min-w-0 items-center gap-1">
                                <MapPin className="size-3 shrink-0" />
                                <span className="truncate">{showMarks(e.location)}</span>
                              </span>
                            )}
                            {other && <span className="shrink-0">{other}</span>}
                          </div>
                        )}
                      </div>
                    </button>
                    {e.link && (
                      <a
                        href={e.link}
                        target="_blank"
                        rel="noreferrer"
                        title="Open in Google Calendar"
                        aria-label={`Open ${titleOf(e)} in Google Calendar`}
                        className="flex w-11 shrink-0 items-start justify-center pt-3 text-muted-foreground/70 transition-colors outline-none hover:bg-foreground/[0.03] hover:text-foreground focus-visible:text-foreground"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** "11:00 AM – 12:00 PM" in a narrow column: it wraps after the dash, never between "12:00" and "PM". */
function WrapAtDash({ text }: { text: string }) {
  const [from, to] = text.split(" – ");
  if (to === undefined) return <>{text}</>;
  return (
    <>
      <span className="whitespace-nowrap">{from} –</span> <span className="whitespace-nowrap">{to}</span>
    </>
  );
}
