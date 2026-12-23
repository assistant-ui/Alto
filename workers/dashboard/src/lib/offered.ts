// Whether the person may add an app to this shell: asked by every way one is got (hosted.ts installFrom's `allowed`),
// before anything of it is kept.
import { copyOf } from "../../app-moves";
import { isTeamOnly } from "../../team-apps";
import { listApps } from "./apps";
import { CloudError, askOffered, ownCloudTree } from "./cloud";

/** Throws for an app offered to the team alone (team-apps.ts) that isn't here, unless the cloud says it is this person's to add (workers/cloud/offers.ts). */
export async function offered(did: string): Promise<void> {
  if (!isTeamOnly(did) || copyOf(await listApps(), did)) return;
  try {
    await askOffered(did);
  } catch (e) {
    // The cloud's own refusal says why; signed out, it can't tell who asks.
    if (e instanceof CloudError && (e.code === "signed-out" || e.code === "sign-in-required")) throw new Error("Sign in to Alto to add this app.");
    throw e;
  }
}

/** The same for a link that names a file: its app comes with it only once the cloud lists that file for this person. An id alone is anyone's to write. */
export const offeredWith = (file: string) => async (did: string): Promise<void> => {
  if (isTeamOnly(did) && !(await ownCloudTree()).files.some((f) => f.id === file)) await offered(did);
};

/** No question to ask: the App Store listed the app for this person, or a file that is theirs or shared with them, as its host said, runs on it. */
export const alreadyOffered = async (): Promise<void> => {};
