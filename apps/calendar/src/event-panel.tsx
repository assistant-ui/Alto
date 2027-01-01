// The calendar's side panel: one event, with when and where it is, the call to join, its guests and their answers, and
// its description.
import { Button } from "alto-ui";
import { showMarks } from "alto-ui/hidden-marks";
import { ExternalLink, MapPin, Repeat, Users, Video, X } from "lucide-react";
import type { CalendarEvent } from "../backend/src/index";
import { endMs, JOIN_EARLY_MS, joinLink, startMs } from "./calendar";
import { clockRange, dayLabel, Dot, otherZone, RsvpMark, rsvpLabel, titleOf } from "./parts";
import type { CalendarInfo } from "./use-calendar";

const callOf = (url: string) => (/zoom\.(us|com)/.test(url) ? "Zoom" : /meet\.google/.test(url) ? "Google Meet" : /teams\.(microsoft|live)/.test(url) ? "Teams" : "meeting");

export function EventPanel({ event: e, zone, now, calendar, onClose }: { event: CalendarEvent; zone: string; now: number; calendar: CalendarInfo | undefined; onClose: () => void }) {
  const s = startMs(e, zone);
  const en = endMs(e, zone);
  const people = e.attendees ?? [];
  const counts = (["accepted", "tentative", "declined", "none"] as const).map((r) => [r, people.filter((p) => p.response === r).length] as const).filter(([, n]) => n);
  const call = joinLink(e);
  const joinable = now >= s - JOIN_EARLY_MS && now < en;
  const other = otherZone(e, zone);
  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* Alone on a narrow page, it starts after the shell's own mark. */}
      <header className="flex h-12 shrink-0 items-center gap-2 px-4 @max-3xl:ps-[calc(1rem+var(--mark-space,0px))]">
        <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-muted-foreground">
          <Dot hue={calendar?.hue} />
          <span className="truncate">{calendar?.label}</span>
        </div>
        <Button type="button" size="icon-sm" variant="ghost" className="-mr-1.5 text-muted-foreground" onClick={onClose} aria-label="Close" title="Close (Esc)">
          <X />
        </Button>
      </header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-6">
        <div className="space-y-2">
          <h2 className="text-lg leading-snug font-semibold break-words">{titleOf(e)}</h2>
          <div className="text-sm">
            <div className="flex items-center gap-1.5">
              {dayLabel(s, zone, { weekday: "long", month: "long", day: "numeric" })}
              {e.recurring && <Repeat className="size-3.5 text-muted-foreground" aria-label="Repeats" />}
            </div>
            <div className="text-muted-foreground">
              {e.allDay ? "All day" : clockRange(s, en, zone)}
              {other && <span> · {other}</span>}
            </div>
          </div>
        </div>

        {call && (
          <Button asChild variant={joinable ? "default" : "outline"} className="w-full">
            <a href={call} target="_blank" rel="noreferrer">
              <Video />
              Join {callOf(call)}
            </a>
          </Button>
        )}

        {e.link && (
          <Button asChild variant="outline" className="w-full">
            <a href={e.link} target="_blank" rel="noreferrer">
              <ExternalLink />
              Open in Google Calendar
            </a>
          </Button>
        )}

        {e.location && (
          <div className="flex items-start gap-2.5 text-sm">
            <MapPin className="mt-1.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 pt-1 break-words">{showMarks(e.location)}</span>
          </div>
        )}

        {people.length > 0 && (
          <section className="space-y-2">
            <h3 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <Users className="size-3.5" />
              {people.length} {people.length === 1 ? "guest" : "guests"}
              <span className="font-normal">· {counts.map(([r, n]) => `${n} ${rsvpLabel(r).toLowerCase()}`).join(", ")}</span>
            </h3>
            <ul className="space-y-1.5">
              {people.map((a, i) => (
                <li key={i} className="flex min-w-0 items-center gap-2 text-sm">
                  <RsvpMark response={a.response} />
                  <span className="truncate">{showMarks(a.name ?? a.email ?? "Somebody")}</span>
                  {a.self && <span className="text-xs text-muted-foreground">you</span>}
                  {a.organizer && <span className="text-xs text-muted-foreground">organizer</span>}
                  {a.optional && <span className="text-xs text-muted-foreground">optional</span>}
                  {a.name && a.email && <span className="ml-auto truncate pl-2 text-xs text-muted-foreground max-sm:hidden">{showMarks(a.email)}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {e.description && <p className="text-sm break-words whitespace-pre-wrap text-foreground/90">{showMarks(e.description)}</p>}

        {e.organizer && (
          <p className="text-xs break-words text-muted-foreground">
            {showMarks(e.organizer.name ?? e.organizer.email ?? "Someone else")} organizes this one.
            {e.response && ` Your answer: ${rsvpLabel(e.response).toLowerCase()}.`}
          </p>
        )}
      </div>
    </div>
  );
}
