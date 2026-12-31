# Data views

Experimental, not available yet. Build from the repository root with the workspace SDK.

```sh
for app in candidates shortlist entries; do
  pnpm exec vite build apps/examples/data-views/$app -c apps/examples/data-views/vite.config.ts
done
```

Alto ignores `embedData` from Entries by default. To try it locally, add the DID of your own Entries build to `DATA_VIEW_HOSTS` in [data-view-hosts.ts](../../../workers/dashboard/src/runtime/sandbox/data-view-hosts.ts), then build the dashboard with `VITE_DATA_VIEWS=1`.

Sign in and add each folder’s `dist/app.wbn`. Open Candidates and Shortlist once each to create their separate home files. Open Entries and choose Candidates. The first record says Iris Bell even though the entry says “Wrong name”. Press once to unlock, then Interview to save the step and answer. Next entry locks the view again. The third ID has no record. The fourth entry has a different author and shows only text. Use Open with… to try Shortlist or forget the choice.

The author and agent IDs in Entries are fixtures. In a real inbox compare the recorded author with the signed-in person’s own agent before calling `embedData` or `update`. Leave everyone else’s entries as text.
