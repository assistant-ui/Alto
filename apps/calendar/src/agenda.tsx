// The agenda: the next two weeks as a list, a heading for each day that has events.
import { LinkSquare02Icon, Location01Icon, Video01Icon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { Badge, cx, Icon, Tip } from "alto-ui/kit";
import type { CalendarEvent } from "../backend/src/index";
import { agendaDays, daySpan, dayStart, endMs, eventKey, joinLink, startMs, type DayKey } from "./calendar";
import { dayLabel, Dot, hoursOn, otherZone, rsvpLabel, titleOf } from "./parts";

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
  onSelect: (e: CalendarEvent, button: HTMLButtonElement) => void;
}) {
  const list = agendaDays(events, days);
  if (!list.length) return <div className="alone">{empty}</div>;
  return (
    <div className="cal-agenda">
      {list.map(({ day, events: dayEvents }) => {
        const noon = dayStart(day) + 43_200_000;
        return (
          <section key={day} aria-label={dayLabel(noon, zone, { weekday: "long", month: "long", day: "numeric" })}>
            <h3>
              <span aria-current={day === today ? "date" : undefined}>{day === today ? "Today" : dayLabel(noon, zone, { weekday: "long" })}</span>
              {dayLabel(noon, zone, { month: "short", day: "numeric" })}
            </h3>
            <ul>
              {dayEvents.map((e) => {
                const s = startMs(e);
                const en = endMs(e);
                const past = en < now;
                const live = s <= now && now < en;
                const span = e.allDay ? daySpan(e) : null;
                const other = otherZone(e, zone);
                return (
                  <li key={eventKey(e)}>
                    <button
                      data-event={e.id}
                      aria-pressed={selected === eventKey(e)}
                      data-response={e.response}
                      onClick={(ev) => onSelect(e, ev.currentTarget)}
                      className={cx("cal-entry", past && "is-past")}
                    >
                      <div className="cal-time">
                        {span ? (
                          span.first === span.last ? (
                            "All day"
                          ) : (
                            `All day · ${dayLabel(dayStart(span.last) + 43_200_000, zone, { month: "short", day: "numeric" })}`
                          )
                        ) : (
                          <WrapAtDash text={hoursOn(e, day, zone)} />
                        )}
                      </div>
                      <Dot hue={hues.get(e.calendar)} />
                      <div className="cal-summary">
                        <div className="cal-title">
                          <span>{titleOf(e)}</span>
                          {e.response === "declined" && <span className="sr-only">, {rsvpLabel(e.response)}</span>}
                          {past && day === today && <span className="sr-only">, past</span>}
                          {live && <Badge tone="danger">Now</Badge>}
                        </div>
                        {(e.location || joinLink(e) || other) && (
                          <div className="cal-place">
                            {joinLink(e) && <Icon name={Video01Icon} size={14} />}
                            {e.location && (
                              <span>
                                <Icon name={Location01Icon} size={14} />
                                <span>{showMarks(e.location)}</span>
                              </span>
                            )}
                            {other && <span>{other}</span>}
                          </div>
                        )}
                      </div>
                    </button>
                    {e.link && (
                      <Tip label="Open in Google Calendar">
                        <a href={e.link} target="_blank" rel="noreferrer" className="ib" aria-label={`Open ${titleOf(e)} in Google Calendar`}>
                          <Icon name={LinkSquare02Icon} />
                        </a>
                      </Tip>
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
      <span>{from} –</span> <span>{to}</span>
    </>
  );
}
