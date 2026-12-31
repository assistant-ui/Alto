// The app around a screen decides where it lies and could lure a press. For now only Inbox may show one.
// For an app that only draws, @alto-os/shell's data stays open to every host.
export const SCREEN_HOSTS = ["did:web:assistant-ui.com:apps:board"];

// Whose screens may open. For now only Calendar's.
export const SCREEN_APPS = ["did:web:alto-os.com:apps:calendar"];
