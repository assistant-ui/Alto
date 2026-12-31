# Reuse an app page

## Problem

Inbox wants to open two replies side by side without rebuilding Mail’s composer. Changing
whether someone can save a draft must preserve unsaved text. An app action and a site
tool with the same name must not grant each other access.

## Decision

- A screen is an ordinary page of the app. Mail builds it and decides how to render it.
  The site opens it at its path through the existing loader. Without a path, the same
  bundle opens the full app. Use a fresh embed for a different record, person or task.
- The app lists its HTML entries and their input validators in the Vite plugin’s
  `screens` option. The plugin owns discovery. A website that already knows a path
  can open it without manifest lookup or a particular build tool. The example also
  gives Vite the entries directly for plugins that predate this option.
- Use the existing `data` and `alto.onData` channel. The app checks the input and
  binds the allowed actions to it. A site can change the data, actions or tools without
  replacing the frame. The page controls how it preserves edits across updates.
- The site chooses app actions by exact path. These affect the controls a cooperating
  app shows. Site tools are separate. To withdraw access, remove the tool itself.
  Authorize each operation in the handler and bind writes to the selected record.
- Mail can return a result through a site tool. The site checks the reply and settles
  the caller on completion, cancellation or teardown. Other apps can use their own
  conventions. A result alone proves neither permission nor a write.
- Frames of one app on one site normally share an origin. Use distinct salts for
  isolation. No action list restricts the app’s network, AI or backend.

## Scope and verification

Website embeds only. Installed-app discovery, framework plugins, generated layouts
and email delivery are outside this change. Check a built bundle’s pages and schemas,
simultaneous editors, reordered and withdrawn actions, tool changes during validation
and writes, invalid input, completion, cancellation, reopening, the standalone app and
the published-package download. Try a plain HTML page as well as Mail.
