import type { Invite } from "../../../../cloud/files/sharing/inbox";
import { noAnswer } from "../../platform/cloud/refusal";
import { fileName } from "../../../../../packages/protocol/src/shown-name";
import { limited } from "../../platform/cloud/answer-limit";
import { CloudError, cloudJson, lostAnswer } from "../../platform/cloud/request";
import { dropLiveWorkersCache } from "../../runtime/live-workers/cache";
import { dropCloudTreeCache } from "../listing/cloud-cache";
import { notifyLiveFilesChanged } from "../livefile/records";

export type { Invite };

/** The shares waiting on this person's answer: none where there is no cloud. */
export async function invites(): Promise<Invite[]> {
  return (await cloudJson<{ invites: Invite[] }>("/invites")).invites.map((i) => ({ ...i, title: fileName(i.title) }));
}

/**
 * Accepts (the file is theirs as the role it names) or declines (gone for both sides) one invite. With its answer lost it
 * is asked again: that does nothing twice, and the cloud says what became of the first.
 */
export async function answerInvite(i: Pick<Invite, "app" | "id">, accept: boolean): Promise<void> {
  const online = navigator.onLine;
  const unsure = () => new CloudError("unreachable", noAnswer(online ? "once" : "repeatable"), {}, false, true);
  const ask = () => cloudJson("/invites", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: i.app, id: i.id, accept }) });
  const again = async () => {
    // A deploy that cut it off is over in a moment.
    await new Promise((go) => setTimeout(go, 1_000));
    await ask().catch((e: unknown) => {
      if (accept || !(e instanceof CloudError && e.code === "no-invite")) throw e;
    });
  };
  try {
    await limited("change", unsure, () =>
      ask()
        .catch((e: unknown) => (lostAnswer(e) ? again() : Promise.reject(e)))
        .catch((e: unknown) => {
          throw lostAnswer(e) ? unsure() : e;
        }),
    );
  } finally {
    // Whatever was heard: an accepted file is in every list, and an invite that is gone in none.
    dropCloudTreeCache();
    dropLiveWorkersCache(i.app);
    notifyLiveFilesChanged();
    window.dispatchEvent(new Event(INVITE_ANSWERED));
  }
}
/** An invite was answered here, on Home or from its notice: the other goes too. */
export const INVITE_ANSWERED = "alto:invite-answered";
