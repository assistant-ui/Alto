// The calendar's side panel: one event, with when and where it is, the call to join, its guests and their answers, and
// its description. One of the person's own has Edit and Delete, an invitation an answer; of any other it says why it can't be
// changed.
import { Cancel01Icon, Delete02Icon, LinkSquare02Icon, Location01Icon, PencilEdit02Icon, RepeatIcon, UserGroupIcon, Video01Icon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { Icon, IconButton } from "alto-ui/kit";
import type { Answer, CalendarEvent } from "../backend/src/index";
import { wordsOf } from "../shared/words";
import { endMs, JOIN_EARLY_MS, joinLink, startMs } from "./calendar";
import { Dot, otherZone, RsvpMark, rsvpLabel, titleOf, whenOf } from "./parts";
import type { CalendarInfo } from "./use-calendar";

const callOf = (url: string) => (/zoom\.(us|com)/.test(url) ? "Zoom" : /meet\.google/.test(url) ? "Google Meet" : /teams\.(microsoft|live)/.test(url) ? "Teams" : "meeting");

/** The words of an invite's card in Inbox too (invite.tsx). */
const ANSWERS: { value: Answer; label: string }[] = [
  { value: "accepted", label: "Accept" },
  { value: "tentative", label: "Maybe" },
  { value: "declined", label: "Decline" },
];
/** Somebody else's event the person is asked to, which they can answer. */
export const isInvited = (e: CalendarEvent) => !!e.organizer?.email && e.response !== undefined;

export function EventPanel({
  event: e,
  zone,
  now,
  calendar,
  autoFocus,
  busy,
  onEdit,
  onRemove,
  onAnswer,
  onClose,
}: {
  event: CalendarEvent;
  zone: string;
  now: number;
  calendar: CalendarInfo | undefined;
  autoFocus: boolean;
  /** A change to it is on its way. */
  busy: boolean;
  onEdit: () => void;
  onRemove: () => void;
  onAnswer: (answer: Answer) => void;
  onClose: () => void;
}) {
  const s = startMs(e);
  const en = endMs(e);
  const [days, hours] = whenOf(e, zone);
  const people = e.attendees ?? [];
  const counts = (["accepted", "tentative", "declined", "none"] as const).map((r) => [r, people.filter((p) => p.response === r).length] as const).filter(([, n]) => n);
  const call = joinLink(e);
  const joinable = now >= s - JOIN_EARLY_MS && now < en;
  const other = otherZone(e, zone);
  const invited = isInvited(e);
  const notes = e.description && wordsOf(e.description);
  return (
    <>
      <header>
        <Dot hue={calendar?.hue} />
        <span>{calendar?.label}</span>
        <div className="pill">
          {e.mine && <IconButton icon={PencilEdit02Icon} label="Edit" disabled={busy} onClick={onEdit} />}
          {(e.mine || invited) && (
            <>
              <IconButton icon={Delete02Icon} label={e.mine ? "Delete" : e.response === "declined" ? "Take off my calendar" : "Decline and take off"} shortcut="Delete" className="is-danger" disabled={busy} onClick={onRemove} />
            </>
          )}
          <IconButton icon={Cancel01Icon} label="Close" shortcut="Esc" autoFocus={autoFocus} onClick={onClose} />
        </div>
      </header>
      <div className="cal-details">
        <div>
          <h2>{titleOf(e)}</h2>
          <div className="cal-date">
            {days}
            {e.recurring && (
              <span role="img" aria-label="Repeats">
                <Icon name={RepeatIcon} />
              </span>
            )}
          </div>
          <div className="cal-secondary">
            {hours}
            {other && <span> · {other}</span>}
          </div>
        </div>

        {invited && (
          <div className="cal-answers" role="group" aria-label="Your answer">
            {ANSWERS.map(({ value, label }) => (
              <button key={value} type="button" className="outline-btn" aria-pressed={e.response === value} disabled={busy} onClick={() => e.response !== value && onAnswer(value)}>
                {label}
              </button>
            ))}
          </div>
        )}

        {call && (
          <a className={joinable ? "solid-btn" : "outline-btn"} href={call} target="_blank" rel="noreferrer">
            <Icon name={Video01Icon} />
            Join {callOf(call)}
          </a>
        )}

        {e.link && (
          <a className="outline-btn" href={e.link} target="_blank" rel="noreferrer">
            <Icon name={LinkSquare02Icon} />
            Open in Google Calendar
          </a>
        )}

        {e.location && (
          <div className="cal-location">
            <Icon name={Location01Icon} />
            <span>{showMarks(e.location)}</span>
          </div>
        )}

        {people.length > 0 && (
          <section>
            <h3>
              <Icon name={UserGroupIcon} />
              {people.length} {people.length === 1 ? "guest" : "guests"}
              <span>· {counts.map(([r, n]) => `${n} ${rsvpLabel(r).toLowerCase()}`).join(", ")}</span>
            </h3>
            <ul>
              {people.map((a, i) => (
                <li key={i}>
                  <RsvpMark response={a.response} />
                  <span className="cal-guest">{showMarks(a.name ?? a.email ?? "Somebody")}</span>
                  {a.self && <span>you</span>}
                  {a.organizer && <span>organizer</span>}
                  {a.optional && <span>optional</span>}
                  {a.name && a.email && <span className="cal-email">{showMarks(a.email)}</span>}
                </li>
              ))}
            </ul>
          </section>
        )}

        {notes && <p className="cal-description">{showMarks(notes)}</p>}

        {e.organizer && (
          <p className="cal-organizer">
            {showMarks(e.organizer.name ?? e.organizer.email ?? "Someone else")} organizes this one.
            {e.response === "none" && " You haven’t answered yet."}
          </p>
        )}
        {!e.mine && !e.organizer && calendar && <p className="cal-organizer">{calendar.writable ? "Google keeps this one itself, so it can’t be changed here." : "You can read this calendar, but not change it."}</p>}
      </div>
    </>
  );
}
