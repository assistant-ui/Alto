// Served when this origin has no app stored (no service worker, or an empty
// store). Tells appOS, which then boots the app the long way. On an app's
// companion origin it gets the app's bundle from the app instead (companion.ts).
import { companionApp } from "./config";
import { parentFrame } from "./parent";

const msg = document.getElementById("msg")!;
const app = companionApp(location.origin);
if (app) {
  void import("./companion").then(({ startCompanion }) =>
    startCompanion(app, (text) => {
      msg.textContent = text;
      msg.hidden = false;
    }),
  );
} else {
  const parent = parentFrame();
  if (parent && "trusted" in parent) window.parent.postMessage({ type: "appos:empty" }, parent.origin);
  else msg.hidden = false;
}
