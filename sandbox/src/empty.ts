// Served when this origin has no app stored (no service worker, or an empty
// store). Tells appOS, which then boots the app the long way. It says nothing
// but that, so it goes to whatever page frames it.
if (window.parent !== window) window.parent.postMessage({ type: "appos:empty" }, "*");
else document.getElementById("msg")!.hidden = false;
