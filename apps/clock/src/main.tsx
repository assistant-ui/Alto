// Clock's page: the time here, large, and a row for each city the person picks, in Base's Alto layer. The cities are a preference kept in
// this browser (localStorage), which Alto treats as a cache: Safari clears it at every quit.
import "./styles.css";
import { Add01Icon, ArrowDown01Icon, Cancel01Icon, Moon02Icon, Sun03Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Select, SelectContent, SelectItem, SelectItemIndicator, SelectItemText, SelectTrigger, SelectValue } from "@ui-sdk/react/select";
import { memo, useEffect, useState } from "react";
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

// These are given a wall time read as if it were UTC, so neither keeps the time zone the page opened in when the device moves to another.
const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const date = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });

const clocks = new Map<string, Intl.DateTimeFormat>();
/** A zone's own clock, made once: making one is what costs. */
function clockOf(timeZone: string): Intl.DateTimeFormat {
  let clock = clocks.get(timeZone);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" });
    clocks.set(timeZone, clock);
  }
  return clock;
}

/** A zone's offset from UTC at an instant, in minutes: its wall time to the minute read as if it were UTC, less the instant
 * (which is up to a minute past that wall minute, so the difference rounds up). */
function offset(now: number, timeZone: string): number {
  const parts = clockOf(timeZone).formatToParts(now);
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return Math.ceil((Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute")) - now) / 60_000);
}

/** The wall time that many minutes from UTC, read as if it were UTC. */
const wall = (now: number, minutes: number) => new Date(now + minutes * 60_000);

/** How far a zone is from here, in words, by both offsets: "3 hours ahead", "5.5 hours behind", "Same time". */
function apart(there: number, here: number): string {
  const hours = (there - here) / 60;
  if (!hours) return "Same time";
  const n = Math.abs(hours);
  return `${n} ${n === 1 ? "hour" : "hours"} ${hours > 0 ? "ahead" : "behind"}`;
}

/** Whether it is day at a wall time: 6 in the morning to 6 at night. */
const day = (at: Date) => at.getUTCHours() >= 6 && at.getUTCHours() < 18;

/** The cities, which change by the minute, or as `here`, the offset of the time here, does. */
const Cities = memo(function Cities({ minute, here }: { minute: number; here: number }) {
  const now = minute * 60_000;
  const [zones, setZones] = useState(load);
  const left = Object.keys(CITIES).filter((z) => !zones.includes(z));
  const [pick, setPick] = useState("");
  const choice = left.includes(pick) ? pick : (left[0] ?? "");
  // Another window changed them, or the browser's storage was cleared (no key).
  useEffect(() => {
    const changed = (e: StorageEvent) => (e.key === KEY || e.key === null) && setZones(load());
    addEventListener("storage", changed);
    return () => removeEventListener("storage", changed);
  }, []);
  /** Changes what is kept now, not what this window last saw. */
  const change = (to: (kept: string[]) => string[]) => {
    const next = to(load());
    setZones(next);
    localStorage.setItem(KEY, JSON.stringify(next));
  };

  return (
    <section className="cities">
      <h2>Cities</h2>
      {zones.length ? (
        <ul className="city-list">
          {zones.map((z) => {
            const there = offset(now, z);
            const at = wall(now, there);
            return (
              <li key={z} className="city">
                <HugeiconsIcon icon={day(at) ? Sun03Icon : Moon02Icon} size={16} strokeWidth={1.5} />
                <div className="city-name">
                  <p>{CITIES[z]}</p>
                  <p>{apart(there, here)}</p>
                </div>
                <span className="city-time">{time.format(at)}</span>
                {/* The second press of two is on the next city, which has moved up. */}
                <button type="button" className="icon-button" aria-label={`Remove ${CITIES[z]}`} data-tip="Remove city" onClick={(e) => e.detail < 2 && change((kept) => kept.filter((x) => x !== z))}>
                  <HugeiconsIcon icon={Cancel01Icon} size={16} strokeWidth={1.5} />
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="empty">No cities yet. Add one to see its time.</p>
      )}
      {left.length > 0 && (
        <form
          className="add"
          onSubmit={(e) => {
            e.preventDefault();
            if (choice) change((kept) => [...kept.filter((z) => z !== choice), choice]);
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
  );
});

function Clock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    // As each second starts, and at once when the page is back. A hidden page waits.
    const tick = () => {
      clearTimeout(timer);
      const at = new Date();
      setNow(at);
      if (!document.hidden) timer = setTimeout(tick, 1000 - at.getMilliseconds());
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("pageshow", tick);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("pageshow", tick);
    };
  }, []);

  const here = -now.getTimezoneOffset();
  const local = wall(now.getTime(), here);

  return (
    <main className="clock">
      <header className="now">
        <p className="now-label">Local time</p>
        <h1 className="now-time">
          {time.format(local)}
          <small>{String(now.getSeconds()).padStart(2, "0")}</small>
        </h1>
        <p className="now-date">{date.format(local)}</p>
      </header>
      <Cities minute={Math.floor(now.getTime() / 60_000)} here={here} />
    </main>
  );
}

createRoot(document.getElementById("root")!).render(<Clock />);
