# Reusable screens

Inbox opens two replies side by side. Choose View Compose request to see the data behind either one. Edit a reply, press Save draft, then open Saved drafts. Switch to Full Mail app to use the same editor and list on Mail’s own drafts.

[Mail](app/mail.tsx) uses ordinary React components. Its [screen descriptions](app/screens.ts) say which ones a caller can request and what data they take. [The app](app/open.tsx) checks the request before picking a component.

[Inbox](host/src/host.tsx) chooses which actions each editor gets. [Mail’s storage adapter](host/src/mail.ts) binds each save to one draft. The list gets only a subject, a short preview and an ID per draft. Both views keep changes in memory until you reload. No account or model is needed.

## Try it

1. Type different messages for Maya and Sam. Save Sam’s first. Open **Saved drafts**. Only his preview should change.
2. Switch to **Full Mail app**. Choose a draft, edit it, then choose the other draft and come back. Your unsaved text stays with the first draft.
3. Switch back to **Inbox** and save Maya’s changes.
4. Run `npm --prefix app run --silent screens` in the project folder. It prints the JSON Schema an agent can use to choose a screen.

## Notes

An agent could return `{ screen: "Compose", input: { to: "Sam", subject: "Friday", body: "See you at ten." } }`. This example supplies fixed requests. The site picks the bundle it trusts, the data it can share and the tools to offer. Screen names belong to this app.

In the workspace, Mail declares each view with `alto.experimental.screen` and opens it with `openScreen`. The shell supplies `unstable_screen` and checks the allowed tools on each call. The Code tab and ZIP use the published packages. Their two adapters read the request through a site tool named `readScreen` and offer only the selected actions.

Remove `allow={["saveDraft"]}` from the editor in Inbox to open it read-only. Give each task its own keyed frame. Keep the editor mounted while someone is typing. Open a fresh list to see the latest saves.

The `saveDraft` tool checks the returned text and uses the draft ID the site captured. A recent press doesn’t prove consent. Ask for confirmation on the site before doing anything irreversible.
