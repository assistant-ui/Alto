import "alto-ui/kit.css";
import { alto } from "@alto-os/sdk";
import { showMarks } from "alto-ui/hidden-marks";
import { ErrorLine } from "alto-ui/kit";
import { onPageBack } from "alto-ui/on-page-away";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ScreenData } from "../../../packages/protocol/src/screen-schemas";
import { realTime } from "../../../packages/protocol/src/screen-types";
import { callDirect } from "../../shared/direct";
import type { InviteDay, ShownNotes } from "../backend/src/index";
import { daysOf, occurrenceStart, timeChanged } from "./dates";
import { InviteDetails, listed } from "./invite-details";
import "./screen.css";

type Entry = ScreenData<"calendar-invite">["invite"];
type Answer = "accepted" | "tentative" | "declined";
const answers = { accepted: "Accepted", tentative: "Maybe", declined: "Declined" };
const root = document.getElementById("root")!;
const respond = root.hasAttribute("data-respond");
const page = createRoot(root);

const words = (value: unknown) => typeof value === "string" && value.trim() ? value : undefined;

// Take only the fields we draw. In particular the entry's events and time zone never describe this person's day.
function proposal(entry: Entry) {
  return {
    summary: words(entry.title) ?? "Calendar invite",
    start: entry.start, end: entry.end, allDay: false,
    who: words(entry.who), location: words(entry.place), description: words(entry.note) as ShownNotes | undefined,
  };
}

async function readDay(entry: Entry): Promise<InviteDay | null> {
  const id = (await alto.liveFile())?.actor;
  if (!id) return null;
  const worker = await alto.liveWorkers.open(id);
  const read = ({ first, after }: ReturnType<typeof daysOf>) => callDirect<InviteDay | null>(worker, "invite", {
    id: words(entry.id), at: occurrenceStart(entry.start), start: new Date(first).toISOString(), end: new Date(after).toISOString(),
  });
  const days = daysOf(proposal(entry));
  const day = await read(days);
  if (day?.state !== "found") return day;
  // Google may have moved it to another local day since the entry was written.
  const actual = daysOf(day.event);
  return actual.first === days.first && actual.after === days.after ? day : read(actual);
}

function statusOf(day: InviteDay, entry: Entry): { message?: string; canAnswer: boolean } {
  switch (day.state) {
    case "no-id":
      return { canAnswer: true };
    case "invalid-id":
      return { message: "Couldn’t look up this invite in Google Calendar.", canAnswer: true };
    case "missing":
      // One that can't be read may have it: the day says so below.
      return { message: `This invite isn’t in the calendar of ${listed(day.accounts)}.${day.ended.length ? "" : " If it came to another account, press Calendar above and add that one."}`, canAnswer: true };
    case "removed":
      return { message: day.ended.length ? `This is no longer in the calendar of ${listed(day.accounts)}.` : "This is no longer in your calendar.", canAnswer: true };
    case "found":
      if (!timeChanged(day.event, entry)) return { canAnswer: true };
      // The event moved, or the series has no occurrence at this time.
    case "changed":
      return { message: "The time has changed since this invite.", canAnswer: false };
    default:
      return day satisfies never;
  }
}

function Screen({ entry, answer, frozen }: { entry: Entry; answer?: Answer; frozen: boolean }) {
  const [result, setResult] = useState<InviteDay | null | "failed">();
  const [unsent, setUnsent] = useState(false);
  useEffect(() => {
    if (frozen || entry.state === "cancelled") return;
    let current = true;
    let reading = false;
    let known = false;
    const read = async () => {
      if (reading) return;
      reading = true;
      const value = await readDay(entry).catch(() => "failed" as const);
      if (!current) return;
      reading = false;
      const got = value !== null && value !== "failed";
      // What was read stays when reading it again fails.
      if (known && !got) return;
      known = got;
      setResult(value);
    };
    const readMissing = () => known ? undefined : read();
    void read();
    // It may have been answered or moved while the person was away.
    const stop = onPageBack(read);
    document.documentElement.addEventListener("pointerenter", readMissing);
    return () => {
      current = false;
      stop();
      document.documentElement.removeEventListener("pointerenter", readMissing);
    };
  }, [entry, frozen]);

  const day = result === "failed" ? undefined : result;
  if (frozen) {
    return <main><InviteDetails event={proposal(entry)}>{answer && Object.hasOwn(answers, answer) && <p>{answers[answer]}</p>}</InviteDetails></main>;
  }
  if (entry.state === "cancelled") {
    return <main><InviteDetails event={proposal(entry)}><p>This invite was cancelled.</p></InviteDetails></main>;
  }
  const event = day?.state === "found" ? day.event : proposal(entry);
  const title = words(entry.title)?.trim();
  const status = day && statusOf(day, entry);
  const send = (answer: Answer) => setUnsent(!alto.card.answer({ start: entry.start, answer }));
  // Answered in the calendar or by somebody for them, not on this card.
  const response = day?.state === "found" ? day.event.response : entry.state;
  const given = response && Object.hasOwn(answers, response) ? response as Answer : undefined;
  const reading = result === undefined;
  if (words(entry.id) && reading) {
    return <main><div className="spin" role="status" aria-label="Reading your calendar" /></main>;
  }
  return (
    <main>
      <InviteDetails event={event} day={day ?? undefined}>
        {title && title !== event.summary.trim() && <p>The entry calls this invite “{showMarks(title)}”.</p>}
        {status?.message && <p>{status.message}</p>}
        {given && <p>Already answered: {answers[given]}</p>}
        {day === null && <p>Press Calendar above to sign in to Google.</p>}
        {result === "failed" && <ErrorLine>Couldn’t read your calendar. Press Calendar above to try again.</ErrorLine>}
      </InviteDetails>
      {respond && !reading && status?.canAnswer !== false && (
        <div className="invite-actions">
          {given !== "accepted" && <button className={given ? "muted-btn" : "solid-btn"} onClick={() => send("accepted")}>Accept</button>}
          {given !== "tentative" && <button className="muted-btn" onClick={() => send("tentative")}>Maybe</button>}
          {given !== "declined" && <button className="muted-btn" onClick={() => send("declined")}>Decline</button>}
        </div>
      )}
      {unsent && <ErrorLine>Your answer wasn’t sent. Press again.</ErrorLine>}
    </main>
  );
}

let version = 0;
alto.card<"calendar-invite", ScreenData<"calendar-invite">, { answer?: Answer }>({
  // What is shown is kept with the answer, where others may read it. So it is the invite alone, never the person's own day.
  live: (data, show) => show(data),
  draw({ shown, answer, frozen }) {
    const entry = shown?.invite;
    if (typeof entry?.start !== "string" || typeof entry.end !== "string" || !realTime(entry.start) || !realTime(entry.end) || Date.parse(entry.end) < Date.parse(entry.start)) {
      page.render(<main><ErrorLine>This invite needs a valid start and end time.</ErrorLine></main>);
      return;
    }
    page.render(<Screen key={++version} entry={entry} answer={answer?.answer} frozen={frozen} />);
  },
});
