# Reuse an app page

## Problem

Inbox wants to open two replies side by side without rebuilding Mail’s composer. Changing
whether someone can save a draft must preserve unsaved text. An app action and a site
tool with the same name must not grant each other access.

## Decision

- A screen is an ordinary page of the app. Mail builds it and decides how to render it.
  The site opens it at its path through the existing loader. Without a path, the same
  bundle opens the full app. Use a fresh embed for a different record, person or task.
- The build can describe existing pages in `alto.views`. Each path has a JSON Schema
  for input and optional action names and output schema. A caller can inspect these
  before launch with `loadBundle`. The shared packer checks each path against the HTML
  actually in the bundle. The Vite plugin only writes metadata. It creates no routes or HTML,
  imports no page code and makes no choice of renderer.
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
