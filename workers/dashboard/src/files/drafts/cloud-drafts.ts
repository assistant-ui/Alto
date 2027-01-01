import type { GuestClaim, GuestClaimed, GuestDelete, GuestDrafts, GuestRoom } from "../../../../../packages/protocol/src/guest-calls";
import { takenBack } from "../../platform/cloud/answer-limit";
import { lostAnswer } from "../../platform/cloud/refusal";
import { CloudError, cloudJson, readSoon } from "../../platform/cloud/request";
import type { AccountUser } from "../../account/session";

/** How long a sign-in waits for the drafts open as it was made. */
const CLAIM_MS = 6_000;
/**
 * Gives the signed-in person these drafts, made in this browser without an account (LiveWorker ids): the ones that are theirs
 * now. Safe to ask again. Throws the cloud's refusal: guest-claimed, another account has them.
 */
export async function claimDrafts(user: AccountUser, ids: readonly string[]): Promise<number> {
  const post = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [...ids], tz: Intl.DateTimeFormat().resolvedOptions().timeZone } satisfies GuestClaim), signal: AbortSignal.timeout(CLAIM_MS) };
  const lists = await import("./local-drafts");
  try {
    let { moved, left } = await cloudJson<GuestClaimed>("/guest/claim", post);
    // Cut off midway: asked again, it goes on. What is left then is asked about, or done by the cloud itself.
    if (left) ({ moved, left } = await cloudJson<GuestClaimed>("/guest/claim", post).catch(() => ({ moved, left })));
    await lists.draftsClaimed(user, moved);
    return moved.length;
  } catch (e) {
    if (e instanceof CloudError && e.code === "guest-claimed") await lists.draftsLeft(ids);
    // Asking again does nothing twice, so there's no need to check first.
    throw lostAnswer(e) ? new CloudError("unreachable", "The Alto cloud didn't answer. Try again.") : e;
  }
}

/** Deletes these drafts for good, signed in or not. */
export async function deleteDrafts(ids: readonly string[]): Promise<void> {
  await takenBack("The Alto cloud", async () => void (await cloudJson("/guest/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids: [...ids] } satisfies GuestDelete) })), ids.length > 1 ? "these drafts may still be there" : "this draft may still be there");
  await (await import("./local-drafts")).draftsLeft(ids);
}

/** The drafts open in this page go to the person who just signed in. One that gets no answer, or that the Discord gate refused, is asked about later with the others. */
export async function claimOpen(user: AccountUser): Promise<void> {
  try {
    const { openDrafts } = await import("./local-drafts");
    const ids = await openDrafts();
    if (ids.length) await claimDrafts(user, ids);
  } catch (e) {
    if (e instanceof CloudError && e.code === "guest-claimed") (await import("../../shell/panels/say")).say("Another account already has the drafts made in this browser.", true);
  }
}

/** Whether the cloud would make a draft for a new visitor from here now. */
export const roomForDraft = async (): Promise<boolean> => (await readSoon<GuestRoom>("/guest/room")).room;

/** The guest's drafts, as the cloud has them. */
export const guestDrafts = async (): Promise<NonNullable<GuestDrafts>["drafts"]> => (await readSoon<GuestDrafts>("/guest"))?.drafts ?? [];
