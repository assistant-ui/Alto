// Calendar's page: the week, the day or the agenda of the Google accounts signed in from this file, whose events the person
// can change where they let it (allow-changes.tsx), from this app's LiveWorker, called straight from this page, which reads Google Calendar through its publisher's Google OAuth
// client or the person's own; this page never sees a token. Sign in with Google is the host's
// (liveWorker.oauth(googleCalendar)), as Mail's is.
import "./styles.css";
import { AppName } from "alto-ui/app-name";
import { createRoot } from "react-dom/client";
import { callDirect } from "../../shared/direct";
import { googleCalendar, googleCalendarChanges } from "../../shared/google/clients";
import { openGoogleApp } from "../../shared/google/sign-in";
import type { SignedIn } from "../backend/src/index";
import { CalendarView } from "./calendar-view";

void openGoogleApp<{ accounts: SignedIn[]; waiting?: string }>({
  client: googleCalendar,
  words: { app: "Calendar", service: "Google Calendar", api: "Google Calendar API", later: { client: googleCalendarChanges, when: "once you let it change events" }, yours: "your calendar" },
  description: <><AppName /> shows the events of your Google calendars. It only reads them, until you let it change an account’s events.</>,
  account: (status) => status.accounts[0]?.address,
  several: {
    of: (status) => status,
    add: async (worker) => (await callDirect<{ name: string }>(worker, "addAccount")).name,
    forget: (worker, names) => callDirect(worker, "forgetAccount", names),
  },
  // Once it is there it stays, whatever ends: somebody may be writing in it. It says so itself.
  content: (worker, { accounts }, onSettings, shown) => shown || accounts.some((a) => !a.ended) ? <CalendarView worker={worker} accounts={accounts} onAccount={onSettings} /> : null,
}).then((app) => createRoot(document.getElementById("root")!).render(app));
