# Reusable screens

Inbox asks Mail to handle two replies. Save one and cancel the other. Each caller gets its own result. Open **Full Mail app** to use the same editor and list in Mail itself.

[Inbox](host/src/host.tsx) calls [Mail’s adapter](host/src/mail.ts) with a thread ID. The adapter looks up the message, binds the write to that draft and gives Inbox a page to show and a promise to await. The [editor](app/mail.tsx) never chooses an ID to write. This example keeps drafts in memory until you reload. It sends no email.

## Try it

1. Change both replies. Choose **Save draft** for Sam. Open **View reply result** to see his draft ID.
2. Open **Saved drafts**. Only Sam’s preview should have changed.
3. Open **Full Mail app**, edit a draft, choose another and come back. The first draft keeps its text.
4. Return to **Inbox**. Maya’s unsaved text is still there. Choose **Cancel**, then **Reply again**. Mail opens her original draft.
5. Run `npm --prefix app run --silent screens` from the project folder to print the schemas for both pages.

## Notes

In the workspace, Mail has three HTML entries. The Vite plugin writes the [schemas](app/screens.ts) for `/drafts.html` and `/reply.html` to `alto.views` in the built manifest. Both [pages](app/open.tsx) use `alto.onData` to receive and check their input. Mail reports a receipt or cancellation through the `finishReply` site tool. Opening the app normally shows Mail.

The site chooses the path and allowed app actions. The `saveDraft` action depends on a separate `writeBody` site tool. Take that tool out of `services.unstable_tools` to stop writes. Mail keeps the text and hides Save. Removing only the app action changes the controls. Never treat an action name or a recent press as authorization.

The Code tab and ZIP run on published packages. Their adapters open the start page and read the requested path and input once through a `readView` site tool. They demonstrate the same reply and cancellation flow. Live changes to actions and automatic manifest entries need the workspace packages.
