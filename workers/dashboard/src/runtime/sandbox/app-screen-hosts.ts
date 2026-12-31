// The app around a screen decides where it lies and could lure a press. For now only Inbox may show one.
// For an app that only draws, @alto-os/shell's data stays open to every host.
export const SCREEN_HOSTS = ["did:web:assistant-ui.com:apps:board"];
export const opensScreens = (app: { bundleId: string; remote?: unknown }) => !app.remote && SCREEN_HOSTS.includes(app.bundleId);

// Whose screens may open and the names Alto shows on the Get button.
export const SCREEN_APPS: Readonly<Record<string, string>> = {
  "did:web:alto-os.com:apps:calendar": "Calendar",
};
