# Error reports

Inside appOS, the shell sends an app's errors to the host of the file it has open, or to the appOS cloud's log. Embedded, `forwardErrors` sends them to your server, and `onLog` gives your page the app's console.

- The sandbox reports every uncaught error, rejected promise and file that failed to load. An error the app catches and shows, it reports itself with `appos.reportError(code, error)`.
- The page batches reports (a new one waits 5 s for others) and sends each code and message once, with repeats as a `count`: `POST { app, reports: [{ code, message, route?, count }] }`.
- Your endpoint is public, so it checks the body with `readErrorReports` from `@assistant-ui/appos-host/server`. A report carries what failed, never what people wrote.
