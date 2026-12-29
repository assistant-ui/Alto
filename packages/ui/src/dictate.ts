// Dictation in an app (listen.ts). A frame gets the microphone only once the person allowed the app, as its page starts:
// the first time, the app asks and starts again. It names "microphone" in its manifest's alto.apis.
import { alto } from "@alto-os/sdk";
import { listen } from "./listen";

export { canDictate } from "./listen";

/** As `listen`. `mayRestart`: whether the page may start again now. */
export const dictate = ({ mayRestart, ...rest }: Omit<Parameters<typeof listen>[0], "refused"> & { mayRestart: () => boolean }) => listen({ ...rest, refused: () => allow(mayRestart) });

/** After a refusal: asks the person where they never were, and starts the page again to have the microphone. The words where that doesn't help. */
async function allow(mayRestart: () => boolean): Promise<string | undefined> {
  const was = await alto.permissions.query("microphone");
  if (was === "granted" && sessionStorage.getItem("mic")) return "This browser doesn't let apps in Alto listen. Your keyboard's own dictation works.";
  if (was !== "granted" && (await alto.permissions.request("microphone")) !== "granted") return "This app isn't allowed to use the microphone. Allow it in Settings, under App permissions.";
  if (!mayRestart()) return "Allowed. Press Dictate again once this answer is done.";
  sessionStorage.setItem("mic", "1");
  await alto.restart();
  return undefined;
}
