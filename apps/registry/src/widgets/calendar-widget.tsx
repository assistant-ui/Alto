// For the Calendar app (apps/calendar). `events` are its CalendarEvent, as its host gives them.
import { useEffect, useState } from "react";
import "./widget.css";
import "./calendar-widget.css";

export type CalendarEvent = { id: string; summary: string; start: string; end: string; allDay: boolean; location?: string; link?: string };
const MINUTE = 60_000;

function sample(now: number): CalendarEvent[] {
  const quarter = Math.ceil(now / (15 * MINUTE)) * 15 * MINUTE;
  const event = (id: string, summary: string, from: number, long: number, location?: string): CalendarEvent => ({ id, summary, location, allDay: false, start: new Date(quarter + from * MINUTE).toISOString(), end: new Date(quarter + (from + long) * MINUTE).toISOString() });
  return [event("1", "Design review", 15, 45, "Studio"), event("2", "Coffee with Ana", 90, 60, "Fábrica"), event("3", "Call the school", 210, 15)];
}
/** The time, with its day where that isn't today. */
function time(iso: string, now: number): string {
  const at = new Date(iso);
  const today = at.toDateString() === new Date(now).toDateString();
  const day = Math.abs(at.getTime() - now) < 6 * 24 * 60 * MINUTE ? ({ weekday: "short" } as const) : ({ month: "short", day: "numeric" } as const);
  return at.toLocaleString("en", { hour: "numeric", minute: "2-digit", ...(!today && day) });
}
function until({ start, end }: CalendarEvent, now: number): string {
  const minutes = Math.ceil((Date.parse(start) - now) / MINUTE);
  if (minutes <= 0) return `Now, until ${time(end, now)}`;
  if (minutes > 12 * 60) return time(start, now);
  return minutes < 60 ? `In ${minutes} min` : `In ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
}

export default function CalendarWidget({ events, onOpen }: { events?: CalendarEvent[]; onOpen?: (event: CalendarEvent) => void }) {
  // A server doesn't know what time it is for them.
  const [now, setNow] = useState<number>();
  const [own, setOwn] = useState<CalendarEvent[]>([]);
  useEffect(() => {
    setNow(Date.now());
    setOwn(sample(Date.now()));
    const timer = setInterval(() => setNow(Date.now()), MINUTE / 4);
    return () => clearInterval(timer);
  }, []);
  if (!now) return <div className="widget is-card calendar-widget" />;
  const today = new Date(now);
  const coming = (events ?? own).filter((e) => !e.allDay && Date.parse(e.end) > now).sort((a, b) => Date.parse(a.start) - Date.parse(b.start)).slice(0, 3);
  return (
    <div className="widget is-card calendar-widget">
      <p className="calendar-widget-day">
        <span>{today.toLocaleDateString("en", { weekday: "long" })}</span>
        <b>{today.getDate()}</b>
        <small>{today.toLocaleDateString("en", { month: "long" })}</small>
      </p>
      {coming.length ? (
        <ul>
          {coming.map((event, i) => (
            <li key={event.id}>
              <button type="button" data-next={i === 0 || undefined} onClick={() => onOpen?.(event)}>
                <strong>{event.summary}</strong>
                <small>{i ? time(event.start, now) : [until(event, now), event.location].filter(Boolean).join(" · ")}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="calendar-widget-none">Nothing else today</p>
      )}
    </div>
  );
}
