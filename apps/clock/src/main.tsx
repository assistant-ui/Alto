// Clock's page: the time here, large, and a row for each city the person picks, in Base's Alto layer (styles.css). The cities are a preference kept in
// this browser (localStorage), which Alto treats as a cache: Safari clears it at every quit.
import "./styles.css";
import { Add01Icon, ArrowDown01Icon, Cancel01Icon, Moon02Icon, Sun03Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

/** The cities on offer, by IANA time zone. */
const CITIES: Record<string, string> = {
  "Pacific/Honolulu": "Honolulu",
  "America/Los_Angeles": "San Francisco",
  "America/Denver": "Denver",
  "America/Chicago": "Chicago",
  "America/New_York": "New York",
  "America/Sao_Paulo": "São Paulo",
  "Europe/London": "London",
  "Europe/Paris": "Paris",
  "Europe/Berlin": "Berlin",
  "Africa/Lagos": "Lagos",
  "Africa/Johannesburg": "Johannesburg",
  "Europe/Istanbul": "Istanbul",
  "Asia/Dubai": "Dubai",
  "Asia/Kolkata": "Mumbai",
  "Asia/Singapore": "Singapore",
  "Asia/Shanghai": "Shanghai",
  "Asia/Seoul": "Seoul",
  "Asia/Tokyo": "Tokyo",
  "Australia/Sydney": "Sydney",
  "Pacific/Auckland": "Auckland",
};

const KEY = "clock-cities";
const load = (): string[] => {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[]).filter((z) => z in CITIES);
  } catch {
    return [];
  }
};

const time = (now: Date, timeZone?: string) => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone }).format(now);
const date = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric" });

/** A zone's offset from UTC at an instant, in minutes: its wall time to the minute read as if it were UTC, less the instant
 * (which is up to a minute past that wall minute, so the difference rounds up). */
function offset(now: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" }).formatToParts(now);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Math.ceil((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute")) - now.getTime()) / 60_000);
}

/** How far a zone is from here at this instant, in words: "3 hours ahead", "5.5 hours behind", "Same time". */
function apart(now: Date, timeZone: string): string {
  const hours = (offset(now, timeZone) + now.getTimezoneOffset()) / 60;
  if (!hours) return "Same time";
  const n = Math.abs(hours);
  return `${n} ${n === 1 ? "hour" : "hours"} ${hours > 0 ? "ahead" : "behind"}`;
}

/** Whether it is day in a zone: 6 in the morning to 6 at night. */
function day(now: Date, timeZone?: string): boolean {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  return hour >= 6 && hour < 18;
}

function Clock() {
  const [now, setNow] = useState(() => new Date());
  const [zones, setZones] = useState(load);
  const left = Object.keys(CITIES).filter((z) => !zones.includes(z));
  const [pick, setPick] = useState("");
  const choice = left.includes(pick) ? pick : (left[0] ?? "");
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(tick);
  }, []);
  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(zones));
  }, [zones]);

  return (
    <main className="clock">
      <header className="now">
        <p className="now-label">Local time</p>
        <h1 className="now-time">
          {time(now)}
          <small>{String(now.getSeconds()).padStart(2, "0")}</small>
        </h1>
        <p className="now-date">{date.format(now)}</p>
      </header>
      <section className="cities">
        <h2>Cities</h2>
        {zones.length ? (
          <ul className="city-list">
            {zones.map((z) => (
              <li key={z} className="city">
                <HugeiconsIcon icon={day(now, z) ? Sun03Icon : Moon02Icon} size={16} strokeWidth={1.5} />
                <div className="city-name">
                  <p>{CITIES[z]}</p>
                  <p>{apart(now, z)}</p>
                </div>
                <span className="city-time">{time(now, z)}</span>
                <button type="button" className="icon-button" aria-label={`Remove ${CITIES[z]}`} data-tip="Remove city" onClick={() => setZones(zones.filter((x) => x !== z))}>
                  <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.5} />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty">No cities yet. Add one to see its time.</p>
        )}
        {left.length > 0 && (
          <form
            className="add"
            onSubmit={(e) => {
              e.preventDefault();
              if (choice) setZones([...zones, choice]);
            }}
          >
            <Select value={choice} onValueChange={(z) => z && setPick(z)} items={left.map((z) => ({ value: z, label: CITIES[z]! }))}>
              <SelectTrigger className="select" aria-label="City">
                <SelectValue />
                <HugeiconsIcon icon={ArrowDown01Icon} size={16} strokeWidth={1.5} />
              </SelectTrigger>
              <SelectContent className="select-menu" sideOffset={4} alignItemWithTrigger={false}>
                {left.map((z) => (
                  <SelectItem key={z} value={z} className="select-item">
                    <SelectItemText>{CITIES[z]}</SelectItemText>
                    <SelectItemIndicator>
                      <HugeiconsIcon icon={Tick02Icon} size={16} strokeWidth={1.5} />
                    </SelectItemIndicator>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <button type="submit" className="button">
              <HugeiconsIcon icon={Add01Icon} size={16} strokeWidth={1.5} />
              Add city
            </button>
          </form>
        )}
      </section>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Clock />);
