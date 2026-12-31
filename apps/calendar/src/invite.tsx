import "alto-ui/kit.css";
import { alto } from "@alto-os/sdk";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine } from "alto-ui/kit";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ScreenData } from "../../../packages/protocol/src/screen-schemas";
import { realTime } from "../../../packages/protocol/src/screen-types";
import { callDirect } from "../../shared/direct";
import type { InviteDay } from "../backend/src/index";
import { daysOf } from "./dates";
import { InviteDetails } from "./invite-details";
import "./screen.css";

type Entry = ScreenData<"calendar-invite">["invite"];
const root = document.getElementById("root")!;
const respond = root.hasAttribute("data-respond");
const page = createRoot(root);

const words = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;

// Take only the fields we draw. In particular the entry's events and time zone never describe this person's day.
function proposal(entry: Entry) {
  return {
    summary: words(entry.title) ?? "Calendar invite",
    start: entry.start, end: entry.end, allDay: false,
    who: words(entry.who), location: words(entry.place), description: words(entry.note),
  };
}

async function readDay(entry: Entry) {
  const id = (await alto.liveFile())?.actor;
  if (!id) return null;
  const worker = await alto.liveWorkers.open(id);
  const read = ({ first, after }: ReturnType<typeof daysOf>) => callDirect<InviteDay | null>(worker, "invite", {
    id: words(entry.id), start: new Date(first).toISOString(), end: new Date(after).toISOString(),
  });
  const days = daysOf(proposal(entry));
  const day = await read(days);
  if (!day?.event) return day;
  // Google may have moved it to another local day since the entry was written.
  const actual = daysOf(day.event);
  return actual.first === days.first && actual.after === days.after ? day : read(actual);
}

function Screen({ entry }: { entry: Entry }) {
  const [day, setDay] = useState<InviteDay | null>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    readDay(entry).then((value) => current && setDay(value), () => current && setFailed(true));
    return () => { current = false; };
  }, [entry]);

  const event = day?.event ?? proposal(entry);
  const title = words(entry.title)?.trim();
  const moved = event.allDay || Date.parse(event.start) !== Date.parse(entry.start) || Date.parse(event.end) !== Date.parse(entry.end);
  const send = (answer: "accepted" | "tentative" | "declined") => alto.answer({ start: entry.start, answer });
  const reading = day === undefined && !failed;
  if (words(entry.id) && reading) {
    return <main><div className="spin" role="status" aria-label="Reading your calendar" /></main>;
  }
  return (
    <main>
      <InviteDetails event={event} day={day ?? undefined}>
        {title && title !== event.summary.trim() && <p>The entry calls this invite “{showMarks(title)}”.</p>}
        {day && !day.event && words(entry.id) && <p>Not in your calendar yet</p>}
        {day === null && <p>Open Calendar to sign in to Google.</p>}
        {failed && <ErrorLine>Couldn’t read your calendar. Open Calendar to check.</ErrorLine>}
        {moved && <p>The time has changed since this invite.</p>}
      </InviteDetails>
      {respond && !reading && !moved && (
        <div className="invite-actions">
          <button className="solid-btn" onClick={() => send("accepted")}>Accept</button>
          <button className="muted-btn" onClick={() => send("tentative")}>Maybe</button>
          <button className="muted-btn" onClick={() => send("declined")}>Decline</button>
        </div>
      )}
    </main>
  );
}

let version = 0;
alto.onData<"calendar-invite">((data) => {
  const entry = data?.invite;
  if (typeof entry?.start !== "string" || typeof entry.end !== "string" || !realTime(entry.start) || !realTime(entry.end) || Date.parse(entry.end) <= Date.parse(entry.start)) {
    page.render(<main><ErrorLine>This invite needs a valid start and end time.</ErrorLine></main>);
    return;
  }
  page.render(<Screen key={++version} entry={entry} />);
});
