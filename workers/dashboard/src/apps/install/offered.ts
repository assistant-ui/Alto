// Whether the person may add an app to this shell: asked by every way one is got (install-hosted.ts installFrom's `allowed`),
// before anything of it is kept.
import { copyOf } from "../../../app-moves";
import { isTeamOnly } from "../../../team-apps";
import { listApps } from "../records/store";
import type { CatalogApp } from "../catalog/catalog";
import type { FileAt } from "../../runtime/sandbox/embed-file";
import { cloudWord, type AppRef } from "../../runtime/live-workers/hosts";
import { cloudJson, CloudError } from "../../platform/cloud/request";
import { ownCloudFile } from "../../files/listing/own-cloud";
import type { Invite } from "../../files/sharing/invitations";

/** Throws for an app offered to the team alone (team-apps.ts) that isn't here, unless the cloud says it is this person's to add (workers/cloud/apps/store/offers.ts). */
export async function offered(did: string): Promise<void> {
  if (!isTeamOnly(did) || copyOf(await listApps(), did)) return;
  try {
    await askOffered(did);
  } catch (e) {
    // The cloud's own refusal says why; signed out, it can't tell who asks.
    if (e instanceof CloudError && (e.code === "signed-out" || e.code === "sign-in-required")) throw new CloudError("signed-out", `Sign in to ${cloudWord()} to add this app.`);
    throw e;
  }
}

/** The same for a link that names a file: its app comes with it only once the cloud lists that file for this person. An id alone is anyone's to write. */
export const offeredWith = (file: string) => async (did: string): Promise<void> => {
  if (isTeamOnly(did) && !(await ownCloudFile(file)).file) await offered(did);
};

/**
 * No question to ask: `by` is why the app is this person's to add. The App Store listed it for them; or a host answered
 * them with a file that runs on it, theirs or shared with them: in a listing (its AppRef), an invite, or at an address.
 * A link's own word is none of these, nor that of a file whose link alone opens it (/f/): anyone signed in can make one, for any app.
 */
export const alreadyOffered = (_by: CatalogApp | AppRef | Invite | FileAt) => async (): Promise<void> => {};

/** Whether this person may add the app (workers/cloud/apps/store/offers.ts): a CloudError when not. */
const askOffered = (did: string): Promise<unknown> => cloudJson(`/offers?${new URLSearchParams({ app: did })}`);
