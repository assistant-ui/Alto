// Calendar: your Google Calendar (did:web:alto-os.com:apps:calendar). A static bundle with
// one LiveWorker (backend/, a package) that reads and changes the person's events through its publisher's Google OAuth client or
// their own, as Mail reads Gmail; signed into its feed by `pnpm app publish`.
import { staticApp } from "../static-app.vite.ts";

export default staticApp(import.meta.dirname, 10055, {
  screens: [
    { html: "invite.html", type: "calendar-invite", action: "respond", calls: ["invite"] },
    { html: "view.html", type: "calendar-invite", action: "view", calls: ["invite"] },
  ],
});
