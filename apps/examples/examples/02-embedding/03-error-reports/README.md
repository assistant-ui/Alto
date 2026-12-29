# Error reports

See what reaches your server when an embedded app breaks. [The site](host/src/host.tsx) sends batches to `/api/reports` with `forwardErrors`. `onLog` sends console messages to a separate panel.

The sandbox reports uncaught errors, unhandled promise rejections and resources that fail to load. For an error your app handles, call `alto.reportError(code, error)`. Keep names, file contents and secrets out of messages and URLs.

## Try it

1. Click **Load notes** twice in quick succession. The app shows **Your notes didn’t load.**
2. Wait about five seconds for the batch, plus a moment for the page to refresh. Under **Reports the server received**, look for `notes-didnt-load` with a count of two.
3. Try **Throw**, **Reject** or **Missing image** and compare the results.

The sample server calls `readErrorReports` and keeps the last 20 reports in memory. Its GET route shows the log to anyone who can reach the server. Keep it local. Use an access-controlled log and enforce request limits on your own server.
