# Reuse an app page

## Problem

Inbox wants to open two replies side by side without rebuilding Mail’s composer. Changing
whether someone can save a draft must preserve unsaved text. Hiding Save must also
withdraw the site tool that writes that draft.

## Decision

- A screen is an ordinary page of the app. Mail builds it and decides how to render it.
  The site opens it at its path through the existing loader. Without a path, the same
  bundle opens the full app. Use a fresh embed for a different record, person or task.
- The app lists its HTML entries and their input validators in the Vite plugin’s
  `screens` option. The plugin owns discovery. A website that already knows a path
  can open it without manifest lookup or a particular build tool. The example also
  gives Vite the entries directly for plugins that predate this option.
- The site sends the draft and `canSave` together in `data`. Mail checks the input
  in `alto.onData` and updates its composer in place. A change to `canSave` keeps
  the editor mounted and preserves the text.
- The site grants writes only through `services.unstable_tools`. In read-only mode
  it removes `writeBody` and keeps `finishReply` for cancellation. Authorize each
  operation in the handler and bind writes to the selected record.
- For a page opened by path, replacing a tool during input validation retires
  the old handler. Removing a tool also signals work in progress to stop. A
  render after dispatch can replace an inline handler without losing its result.
- Mail can return a result through a site tool. The site checks the reply and settles
  the caller on completion, cancellation or teardown. Other apps can use their own
  conventions. A result alone proves neither permission nor a write.
- Frames of one app on one site normally share an origin. Use distinct salts for
  isolation. A page path leaves the app’s network, AI and backend access unchanged.

## Scope and verification

Website embeds only. Installed-app discovery, framework plugins, generated layouts
and email delivery are outside this change. Check a built bundle’s pages and schemas,
simultaneous editors, read-only mode, tool changes during validation
and writes, invalid input, completion, cancellation, reopening, the standalone app and
the published-package download. Try a plain HTML page as well as Mail.
