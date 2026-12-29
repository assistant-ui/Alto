// For the Clock app (apps/clock). `cities` are its own: a name for each IANA time zone.
import { useEffect, useState, type CSSProperties } from "react";
import { Critter, type CritterName } from "alto-ui/kit";
import "./widget.css";
import "./clock-widget.css";

const CITIES: Record<string, string> = { "Pacific/Honolulu": "Honolulu", "America/New_York": "New York", "Europe/London": "London", "Asia/Tokyo": "Tokyo" };
const LIVES: CritterName[] = ["dash", "pip", "arch", "orb"];

/** The hour there, with its minutes as a part of it, and as people say it. */
function at(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", hour: "numeric", minute: "numeric" }).formatToParts(now);
  const n = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  const [clock, half] = now.toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).split(/\s/);
  return { hour: n("hour") + n("minute") / 60, clock, half };
}

export default function ClockWidget({ cities = CITIES }: { cities?: Record<string, string> }) {
  // A server doesn't know what time it is for them.
  const [now, setNow] = useState<Date>();
  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 5000);
    return () => clearInterval(timer);
  }, []);
  return (
    <ul className="widget is-card clock-widget">
      {Object.entries(cities).slice(0, 4).map(([zone, name], i) => {
        const time = now && at(now, zone);
        const up = !time || (time.hour >= 6 && time.hour < 20);
        // How far the sun, or the moon, has come over: 0 where it rises, 1 where it sets.
        const way = !time ? 0.5 : up ? (time.hour - 6) / 14 : ((time.hour + 4) % 24) / 10;
        return (
          <li key={zone} data-night={!up || undefined} style={{ "--way": way, "--high": Math.sin(way * Math.PI) } as CSSProperties}>
            <span>{name}</span>
            <strong>
              {time?.clock ?? "–"}
              <small>{time?.half}</small>
            </strong>
            <i aria-hidden />
            <Critter name={LIVES[i % 4]!} size={56} asleep={!up} />
          </li>
        );
      })}
    </ul>
  );
}
