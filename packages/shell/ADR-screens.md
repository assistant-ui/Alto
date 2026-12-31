# Reuse a screen in one embed

## Problem

Inbox can put two Mail editors on a page. It should choose what each one can do without implementing
Mail's commands. A name in an agent's request must never grant a tool or choose the record a write targets.

## Decision

- The app declares a schema, a render function and named actions for each screen. The SDK validates the
  input before rendering and binds each permitted action to that instance's input. An app with no request
  opens normally. An unknown screen or invalid request fails closed.
- The site chooses the bundle and passes a request and a separate allow list to the shell. An omitted list
  grants nothing. One embed keeps one request and allow list for its lifetime. Use a fresh embed for a different
  task or person. Keep the frame mounted while someone types.
- The shell sends the screen in the startup reply. This keeps the request fixed even when the site updates
  live data. The existing site channel filters tools on discovery and dispatch. Removing or replacing a
  screen tool aborts its pending calls, including ones waiting for validation. A running write needs the
  handler to honor cancellation. The shell cannot undo a completed write.
- An app that owns a record checks access at its backend. If a site supplies storage, its handler
  captures the authorized record and checks the payload. The frame cannot choose another ID in that call.
  An allow list limits the site's bridge. It cannot police arbitrary code or network access inside an app.

## Scope and verification

This is an experiment for website embeds. Keep existing apps and ordinary site tools working. No new
permission, manifest format, generated UI or mail delivery. Exercise two concurrent editors, a read-only
instance, malformed input, raw calls to omitted tools, replacement during validation, teardown, package
declarations, the standalone app and a clean download.
