// Paste in the workbench's menus reads the clipboard (navigator.clipboard.readText), which this frame may do only
// once the person allowed it: the manifest declares clipboard-read, and Alto (or the site around the app) delegates
// it to the frame as it loads. So the first Paste of the person's that is refused asks (alto.permissions.request),
// and on a yes the app restarts to get it; the workbench keeps unsaved editors across a reload. Ctrl+V needs none of
// this.
import { alto } from "@alto-os/sdk";

/** Makes a refused read ask for the "clipboard" permission, once per page. */
export function askForClipboardOnPaste() {
  const clipboard = navigator.clipboard;
  if (!clipboard?.readText) return;
  const read = clipboard.readText.bind(clipboard);
  let asked = false;
  clipboard.readText = async () => {
    try {
      return await read();
    } catch (error) {
      // No click or key behind the read: it isn't the person's Paste, so it doesn't ask them. Granted already: the
      // refusal is the browser's own (its prompt, or no focus).
      if (asked || !navigator.userActivation.isActive || (await alto.permissions.query("clipboard").catch(() => "denied")) !== "prompt") throw error;
      asked = true;
      if ((await alto.permissions.request("clipboard").catch(() => "denied")) !== "granted") throw error;
      return alto.restart();
    }
  };
}
