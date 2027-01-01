// Someone without an account, a guest: what they make in Canvas and Stickies is a draft on the Alto cloud, a few at a time,
// small, never shared, and deleted 24 hours after it was last open (workers/cloud/files/guests/guest.ts has the limits). Their browser
// holds a cookie page scripts can't read (workers/dashboard/guest.ts); the shell knows the guest's id by it (account/session.ts
// Account). Such an account stays "signed-out": whatever asks for a sign-in asks as before.
//
// A file starts in its page alone: nothing is made, and nothing asked of the cloud, for looking at it. Its app says when
// something changed, and only then it is made (files/move-to-host.ts makeBegun; alto-ui/begun is the app's side).
import { CANVAS_ENTRY, STICKIES_ENTRY } from "../apps/catalog/public-apps";

/** The switch: whether new files without an account start this way. Off, they start in the browser, as they did. Drafts already made open either way. */
const ON: boolean = true;
export const guestDraftsOn = (): boolean => ON;

/** Whether a guest may have drafts of this app, as the cloud has it (GUEST_APPS). */
export const isGuestApp = (did: string): boolean => did === CANVAS_ENTRY.id || did === STICKIES_ENTRY.id;

/** How long a draft lasts, in words. */
export const DRAFT_LASTS = "Deleted 24 hours after it was last open. Anyone using this browser can open it.";
/** Over a draft that has had its day (the cloud's answer "guest-day", or one that is only read). */
export const DRAFT_DAY_OVER = "No more changes without an account today. Sign in to keep going.";
export const DRAFT_GONE = "Drafts made without an account are deleted 24 hours after they were last open.";

/** Why the cloud made no draft, by the live file it was for: said over its page (AppPane), with Sign in, until it is made. */
export const GUEST_REFUSED = "alto:guest-refused";
export interface Refused {
  code: string;
  message: string;
}
export const tellRefused = (file: string, why: Refused | undefined): void => void window.dispatchEvent(new CustomEvent(GUEST_REFUSED, { detail: { file, why } }));

/** The page of a draft, by its live file, had no answer from it: it may be deleted, which the line over the page then says (GuestDraft). */
export const DRAFT_LOST = "alto:draft-lost";
export const tellLost = (file: string): void => void window.dispatchEvent(new CustomEvent(DRAFT_LOST, { detail: file }));
