// Dictation in an app (listen). A frame gets the microphone only once the person allowed the app, as its page starts:
// the first time, the app asks and starts again. It names "microphone" in its manifest's alto.apis.
import { alto } from "@alto-os/sdk";
import { commenting } from "../kit/commenting";
import { listen } from "./listen";

export { canDictate } from "./listen";

/**
 * The app's word on its page starting again now. false, as it says to alto.onRestart: something is on its way and saves
 * by itself. "unsent": something the person added waits for them to send it or take it away (a file in a box). Anything
 * else: go ahead.
 */
export type MayRestart = () => boolean | "unsent" | undefined | void;

/**
 * As `listen`. `mayRestart`: the app's word on what is only on its page (a file on its way, an edit not sent), which
 * alto.restart() asks nobody for. `answering`: an answer is being written, which a restart would cut. `onRestart`: the
 * page starts again, and what is only in the field is to be kept first. A comment half written anywhere on the page
 * (the kit's CommentField) holds it too, whatever the app says.
 */
export const dictate = ({ mayRestart, answering, onRestart, ...rest }: Omit<Parameters<typeof listen>[0], "refused"> & { mayRestart: MayRestart; answering: () => boolean; onRestart?: () => void }) =>
  listen({ ...rest, refused: () => allow(mayRestart, answering, onRestart) });

/** After a refusal: asks the person where they never were, and starts the page again to have the microphone. The words where that doesn't help. */
async function allow(mayRestart: MayRestart, answering: () => boolean, onRestart?: () => void): Promise<string | undefined> {
  const was = await alto.permissions.query("microphone");
  if (was === "granted" && sessionStorage.getItem("mic")) return "This browser doesn't let apps in Alto listen. Your keyboard's own dictation works.";
  if (was !== "granted" && (await alto.permissions.request("microphone")) !== "granted") return "This app isn't allowed to use the microphone. Allow it in Settings, under App permissions.";
  if (answering()) return "Allowed. Press Dictate again once this answer is done.";
  const word = commenting() ? "unsent" : mayRestart();
  if (word === "unsent") return "Allowed. Send or remove what you've added, then press Dictate again.";
  if (word === false) return "Allowed. Press Dictate again once everything is saved.";
  sessionStorage.setItem("mic", "1");
  onRestart?.();
  await alto.restart();
  return undefined;
}
