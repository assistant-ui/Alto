// The shell an app is in may draw a mark of its own over the start of the app's top row (alto.markSpace(): an app that is
// open by itself has Alto's menu there). The kit's top rows keep clear of it by --mark-space: the bar (kit.css) and the
// first head of Panels (panels.css). Read once, as the page starts; without a shell, or in Alto's window, it is nothing.
import { alto } from "@alto-os/sdk";

if (typeof document !== "undefined") void alto.markSpace().then((px) => px && document.documentElement.style.setProperty("--mark-space", `${px}px`), () => {});
