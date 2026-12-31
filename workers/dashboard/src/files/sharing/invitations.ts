import type { Invite } from "../../../../cloud/files/sharing/inbox";
import { noAnswer } from "../../platform/cloud/refusal";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { limited } from "../../platform/cloud/answer-limit";
import { CloudError, cloudJson, lostAnswer } from "../../platform/cloud/request";
import { dropLiveWorkersCache } from "../../runtime/live-workers/cache";
import { notifyLiveFilesChanged } from "../livefile/records";

export type { Invite };

/** The shares waiting on this person's answer: none where there is no cloud. */
export async function invites(): Promise<Invite[]> {
  return (await cloudJson<{ invites: Invite[] }>("/invites")).invites.map((i) => ({ ...i, title: fileName(i.title) }));
}

/**
 * Accepts (the file is theirs as the role it names) or declines (gone for both sides) one invite. With its answer lost it
 * is asked again: that does nothing twice, and the cloud says what became of the first. Not once this gave up on it: the
 * person was told to look, and may have pressed the other since.
 */
export async function answerInvite(i: Pick<Invite, "app" | "id">, accept: boolean): Promise<void> {
  const online = navigator.onLine;
  let over = false;
  const unsure = () => new CloudError("unreachable", noAnswer(online ? "once" : "repeatable"), {}, false, true);
  const ask = () => cloudJson("/invites", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: i.app, id: i.id, accept }) });
  const again = async () => {
    // A deploy that cut it off is over in a moment.
    await new Promise((go) => setTimeout(go, 1_000));
    if (over) throw unsure();
    await ask().catch((e: unknown) => {
      if (accept || !(e instanceof CloudError && e.code === "no-invite")) throw e;
    });
  };
  // Whatever was heard, and however late: an accepted file is in every list, and an invite that is gone in none.
  const told = () => {
    dropLiveWorkersCache(i.app);
    notifyLiveFilesChanged();
    fire();
    windows?.postMessage(null);
  };
  const late = () => {
    over = true;
    told();
    return unsure();
  };
  await limited("change", late, () =>
    ask()
      .catch((e: unknown) => (lostAnswer(e) ? again() : Promise.reject(e)))
      .catch((e: unknown) => {
        throw lostAnswer(e) ? unsure() : e;
      })
      .finally(told),
  );
}
/** An invite was answered, on Home or from its notice, in any window of this browser: it goes from both in each. */
export const INVITE_ANSWERED = "alto:invite-answered";
const fire = () => window.dispatchEvent(new Event(INVITE_ANSWERED));
const windows = typeof BroadcastChannel === "undefined" ? undefined : new BroadcastChannel("alto-invites");
windows?.addEventListener("message", fire);
