# Reusable screens

Inbox asks Mail to handle two replies. Save one and cancel the other. Each caller gets its own result. Open **Full Mail app** to use the same editor and list in Mail itself.

[Inbox](host/src/host.tsx) calls [Mail’s adapter](host/src/mail.ts) with a thread ID. The adapter looks up the message, binds the write to that draft and gives Inbox a page to show and a promise to await. The [editor](app/mail.tsx) never chooses an ID to write. This example keeps drafts in memory until you reload. It sends no email.

## Try it

1. Edit both replies. Under Maya’s **View reply request**, clear **Allow saving Maya’s draft**. Her text stays in place, **Save draft** disappears and **Cancel** still works.
2. Choose **Save draft** for Sam. Open **View reply result** to see his draft ID.
3. Open **Saved drafts**. Only Sam’s preview should have changed.
4. Open **Full Mail app**, edit a draft, choose another and come back. The first draft keeps its text.
5. Return to **Inbox**. Turn saving back on for Maya and keep editing. Choose **Cancel**, then **Reply again**. Mail opens her original draft.

## Notes

Mail has three HTML entries. Without `path`, the full Mail app opens. Inbox [sets `path`](host/src/screen.ts) to `/reply.html` or `/drafts.html`. Both [pages](app/open.tsx) check the input from `alto.onData` with the [same schemas](app/screens.ts) passed to Vite. The build lists the HTML files explicitly so they work with older plugins too. Only versions of the plugin that support `screens` also list the pages and their input schemas in the manifest.

Mail returns a receipt or cancellation through the `finishReply` site tool. The site checks the receipt against its own write before resolving the request.

Inbox passes `canSave` with the message in `data`. When it switches to read-only mode, Mail hides Save and keeps the text. Inbox also removes `writeBody` from `services.unstable_tools` to stop writes. The frame can still call `finishReply` to cancel.
