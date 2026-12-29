import type { Invite } from "../../../../cloud/files/sharing/inbox";
import { noAnswer } from "../../platform/cloud/refusal";
import { fileName } from "../../lib/shown-name";
import { CloudError, cloudJson } from "../../platform/cloud/request";
import { dropCloudTreeCache } from "../listing/cloud-cache";

export type { Invite };

/** The shares waiting on this person's answer: none where there is no cloud. */
export async function invites(): Promise<Invite[]> {
  return (await cloudJson<{ invites: Invite[] }>("/invites")).invites.map((i) => ({ ...i, title: fileName(i.title) }));
}

/** Accepts (the file is theirs as the role it names) or declines (gone for both sides) one invite. */
export async function answerInvite(i: Pick<Invite, "app" | "id">, accept: boolean): Promise<void> {
  await cloudJson("/invites", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ app: i.app, id: i.id, accept }) }).catch((e: unknown) => {
    throw e instanceof TypeError ? new CloudError("unreachable", noAnswer()) : e;
  });
  // Accepted, the file is theirs now: the next /actors, Home's relist right after, must include it.
  dropCloudTreeCache();
  window.dispatchEvent(new Event(INVITE_ANSWERED));
}
/** An invite was answered here, on Home or from its notice: the other goes too. */
export const INVITE_ANSWERED = "alto:invite-answered";
