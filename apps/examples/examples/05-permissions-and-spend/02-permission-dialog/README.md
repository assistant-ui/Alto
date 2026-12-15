# The built-in dialog

The least a host writes to ask first: `permissions={{ ai: "prompt" }}` and no `onPermissionRequest`. `<AppOSApp>` then asks the visitor itself, in a small dialog over the app's frame, the first time the app uses AI.

- "Allow" lets the call through; "Don't allow" fails it with the code `denied`, which the app shows. The answer holds until the page reloads.
- The dialog is plain on purpose. To ask in your own UI, pass `onPermissionRequest` (Asking for permission).
- The app is [a copy of the one from "AI in an app"](app/main.tsx), unchanged.
