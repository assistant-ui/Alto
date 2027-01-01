import { ArrowDown01Icon, Calendar03Icon, Location01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { showMarks } from "alto-ui/hidden-marks";
import { Badge, Fold, Icon, Notice } from "alto-ui/kit";
import { useState, type ReactNode } from "react";
import type { DayEvent, InviteDay } from "../backend/src/index";
import { daysOf, dayKey, hour, interval, when } from "./dates";
import { titleOf } from "./parts";
import "./invite.css";

type Invite = Extract<InviteDay, { state: "found" }>["event"];

function Around({ event, events, more, ended, empty }: { event: Invite; events: DayEvent[]; more: boolean; ended: string[]; empty: string }) {
  const [expanded, setExpanded] = useState(false);
  const { first, after, partial } = daysOf(event);
  const { start, end } = interval(event);
  const rows = events.map((item) => ({ item, ...interval(item) }))
    .filter((other) => other.start < after && other.end > first)
    .sort((a, b) => a.start - b.start);
  const nearby = rows.filter((other) => other.start < end + hour && other.end > start - hour);
  const extra = rows.length - nearby.length;
  const multiple = dayKey(new Date(first)) !== dayKey(new Date(after - 1));
  const row = (other: typeof rows[number], index: number) => {
    const { item } = other;
    const conflict = !item.free && other.start < end && other.end > start;
    return (
      <div className="invite-row" key={index}>
        <span>{when(item, multiple)}</span>
        <span>{titleOf(item)}</span>
        {conflict && <Badge tone="danger">Overlaps</Badge>}
      </div>
    );
  };
  return (
    <section className="invite-day">
      <h3>Your calendar</h3>
      <Fold open={expanded}>{rows.filter((other) => other.end <= start - hour).map(row)}</Fold>
      {nearby.map(row)}
      {!nearby.length && !expanded && !more && !ended.length && <p>{empty}</p>}
      <Fold open={expanded}>{rows.filter((other) => other.start >= end + hour).map(row)}</Fold>
      {extra > 0 && (
        <button type="button" className="tb" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : `${extra} more ${multiple ? "on these days" : "that day"}`}
          <Icon name={ArrowDown01Icon} />
        </button>
      )}
      {(partial || more) && <p>Only part of your calendar is shown.</p>}
      {ended.length > 0 && <Notice tone="warning" title={`Google’s sign-in for ${listed(ended)} has ended, so ${ended.length > 1 ? "their" : "its"} events aren’t here.`}>Press Calendar above to sign in again.</Notice>}
    </section>
  );
}

/** Accounts, by their addresses, in a sentence. */
export const listed = (accounts: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(accounts.map((a) => showMarks(a)));

/** An invite, and the day around it in the person's own calendar. */
export function InviteDetails({ event, day, children }: {
  event: Invite;
  day?: InviteDay;
  children?: ReactNode;
}) {
  return (
    <article className="invite">
      <h2>{titleOf(event)}</h2>
      <div className="invite-facts">
        <p><Icon name={Calendar03Icon} />{when(event)}</p>
        {event.who && <p><Icon name={UserIcon} />{showMarks(event.who)}</p>}
        {event.location && <p><Icon name={Location01Icon} />{showMarks(event.location)}</p>}
      </div>
      {event.description && <p className="invite-note">{showMarks(event.description)}</p>}
      {children}
      {day && (
        // The day is only that of the accounts signed in. Without the invite among them, it may not be the day it is on.
        <Around event={event} events={day.events} more={day.more} ended={day.ended}
          empty={day.state === "found" ? "Nothing else around this time." : `Nothing around this time in the calendar of ${listed(day.accounts)}.`} />
      )}
    </article>
  );
}
