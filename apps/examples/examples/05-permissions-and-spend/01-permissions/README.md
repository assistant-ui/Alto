# Asking for permission

`permissions` sets what the app may do before anyone asks: `"granted"`, `"denied"`, or `"prompt"` (the default), which asks the visitor the first time the app uses the capability.

- With `onPermissionRequest`, the host asks in its own UI and resolves `true` or `false`. Without it, `<AppOSApp>` shows a small built-in dialog over the frame.
- The app is [a copy of the one from "AI in an app"](app/main.tsx), unchanged: it calls AI, and the shell asks first. Say no and the call fails with the code `denied`.
- An answer lasts until the page reloads.
