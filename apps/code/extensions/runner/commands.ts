// The commands between the runner (extension.ts, in the extension host) and the page (src/devhost.ts): the page
// registers the dev host's with the workbench (src/options/dev-host.ts), and runs the runner's for what happens in the dev host.

// VS Code command ids: their "appos" is from before the Alto rename and stays, as VS Code ids do.
/** Opens the Extension Development Host on an extension folder (a URI), or reloads it. */
export const DEV_HOST_OPEN = "appos.devHost.open";
export const DEV_HOST_CLOSE = "appos.devHost.close";
/** Brings the dev host back in front of the editor. */
export const DEV_HOST_SHOW = "appos.devHost.show";
/** The runner's: a line of the dev host's extension host console, or the dev host closed by the person. */
export const DEV_HOST_EVENT = "appos.runner.devHostEvent";

export type DevHostEvent = { type: "output"; level: string; text: string } | { type: "closed" };
