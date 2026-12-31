import { ensureUploaded, forgetUploaded } from "../../apps/install/cloud-bundles";
import { noAnswer } from "../../platform/cloud/refusal";
import { CloudError } from "../../platform/cloud/request";
import { type BackendApp, buildOf, uploadOf } from "./app";
import { BASE, checkSignedIn, sendToCloud, tellAgreed } from "./cloud";

/**
 * The build an app's own calls to the cloud name (backend.fetch(): x-alto-client-hash), held by the cloud first: the
 * bundle goes up only if the cloud doesn't have it. `again`: the cloud said it lost it, so it goes up once more. A lost
 * connection is told in Alto's words here, not in ensureUploaded: a call or a socket says it with a code of its own.
 */
export async function uploadedBuild(app: BackendApp, again = false): Promise<string> {
  await checkSignedIn(app.did);
  if (again) forgetUploaded(app.did, await buildOf(app));
  const [hash] = await Promise.all([ensureUploaded(app.did, uploadOf(app)), app.added && tellAgreed(app)]).catch((e: unknown) => {
    throw e instanceof TypeError ? new CloudError("unreachable", noAnswer()) : e;
  });
  await allowBuildNetwork(app, hash);
  return hash;
}

/** The builds whose network the cloud hasn't taken yet, by `${did} ${hash}`: each keeps trying (allowBuildNetwork). */
const networkTries = new Map<string, Promise<boolean>>();
/** Those it has taken since this page loaded. */
const networkTaken = new Set<string>();

/**
 * Tells the cloud this build runs here (POST /network): the build installed on this device is one the person allowed
 * (checkUpdate holds one that adds hosts till they do), and the cloud runs the app's server for the app's own calls
 * only within what they allowed. Waits for the first try; one that fails keeps
 * trying in the background (the app keeps the build it was handed and doesn't ask again), and a later ask for the
 * same build joins it.
 */
export async function allowBuildNetwork(app: BackendApp, hash: string): Promise<void> {
  const key = `${app.did} ${hash}`;
  // Brought by a link and not pressed yet: its hosts wait, as an update's that adds some do.
  if (app.unpressed || networkTaken.has(key)) return;
  let tries = networkTries.get(key);
  if (!tries) {
    const once = () =>
      sendToCloud(app, new URL(`${BASE}/network`, location.origin), "POST", new Headers(), undefined, AbortSignal.timeout(15_000)).then(
        (res) => res.ok,
        () => false,
      );
    const first = once();
    tries = first;
    networkTries.set(key, first);
    void first.then(async (ok) => {
      for (let wait = 5_000; !ok; wait = Math.min(wait * 2, 300_000)) {
        await new Promise((done) => setTimeout(done, wait));
        ok = await once();
      }
      networkTaken.add(key);
      networkTries.delete(key);
    });
  }
  await tries;
}
