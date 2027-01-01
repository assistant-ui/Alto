// The Google OAuth clients apps sign in with (Alto host-owned sign-in), each the page's (liveWorker.oauth(client)) and
// the backend's (env.alto.oauth(client).token()) alike. No id or secret here: clientId and clientSecret name the
// config values that hold them (the publisher's secrets, else the client the file's owner gives the host).
import type { OAuthClient } from "@alto-os/sdk";

const GOOGLE = {
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  params: { access_type: "offline", prompt: "consent" },
  clientId: "GOOGLE_CLIENT_ID",
  clientSecret: "GOOGLE_CLIENT_SECRET",
} as const;

/** Mail: Gmail, read-only. */
export const gmail = { ...GOOGLE, scopes: ["https://www.googleapis.com/auth/gmail.readonly"] } as const satisfies OAuthClient;

/** Calendar: Google Calendar, read-only. */
export const googleCalendar = { ...GOOGLE, scopes: ["https://www.googleapis.com/auth/calendar.readonly"] } as const satisfies OAuthClient;

/** Calendar, for an account whose person lets it change events: one that signs in so can read with googleCalendar too. */
export const googleCalendarChanges = { ...GOOGLE, scopes: [...googleCalendar.scopes, "https://www.googleapis.com/auth/calendar.events"] } as const satisfies OAuthClient;
