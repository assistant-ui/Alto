// Served when this origin has no app stored (no service worker, or an empty
// store). Tells Alto, which then boots the app the long way. It says nothing
// but that, so it goes to whatever page frames it. On an app's companion
// origin it gets the app's bundle from the app instead (companion.ts).
import type { EmptyMessage } from "../../dashboard/src/lib/empty-reason";
import { companionApp } from "./config";

const msg = document.getElementById("msg")!;
const app = companionApp(location.origin);
if (app) {
  void import("./companion").then(({ startCompanion }) =>
    startCompanion(app, (text) => {
      msg.textContent = text;
      msg.hidden = false;
    }),
  );
} else if (window.parent !== window) window.parent.postMessage({ type: "alto:empty", reason: "none" } satisfies EmptyMessage, "*");
else msg.hidden = false;
