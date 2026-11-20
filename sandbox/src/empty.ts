// Served when this origin has no app stored (no service worker, or an empty
// store). Tells appOS, which then boots the app the long way.
import { parentFrame } from "./parent";

const parent = parentFrame();
if (parent && "trusted" in parent) window.parent.postMessage({ type: "appos:empty" }, parent.origin);
else document.getElementById("msg")!.hidden = false;
