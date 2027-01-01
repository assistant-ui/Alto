// Calendar's page: the week, the day or the agenda of the Google account signed in from this file, read-only, from this
// app's LiveWorker, called straight from this page, which reads Google Calendar through its publisher's Google OAuth
// client or the person's own; this page never sees a token. Sign in with Google is the host's
// (liveWorker.oauth(googleCalendar)), as Mail's is.
import "./styles.css";
import { AppName } from "alto-ui/app-name";
import { createRoot } from "react-dom/client";
import { googleCalendar } from "../../shared/google/clients";
import { openGoogleApp } from "../../shared/google/sign-in";
import { CalendarView } from "./calendar-view";

void openGoogleApp<{ account?: string }>({
  client: googleCalendar,
  words: { app: "Calendar", service: "Google Calendar", api: "Google Calendar API", scope: "calendar.readonly", yours: "your calendar" },
  description: <><AppName /> shows your Google Calendar's events, read-only. It never creates, edits or RSVPs to events.</>,
  account: (status) => status.account,
  content: (worker, { account }, onSettings) => account ? <CalendarView worker={worker} account={account} onAccount={onSettings} /> : null,
}).then((app) => createRoot(document.getElementById("root")!).render(app));
