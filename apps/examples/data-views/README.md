# Data views

Experimental, not available yet.

A view is a page of an app. Its path identifies it. Give each view its own HTML file. Candidates starts at `/` with a list of people and their hiring steps. It opens a candidate at `/candidate` and a role at `/role`. Shortlist has its own start page and a read-only `/candidate` view.

[The Vite config](vite.config.ts) passes the app’s HTML files to `build.rolldownOptions.input`. For Candidates these are `index.html`, `candidate.html` and `role.html`. Vite and Alto both serve `candidate.html` at `/candidate`. Only `index.html` needs the manifest link. The `alto()` plugin adds it and packs the pages into one bundle.

Build from the repository root with the workspace SDK.

```sh
for app in candidates shortlist entries; do
  pnpm exec vite build apps/examples/data-views/$app -c apps/examples/data-views/vite.config.ts
done
```

Alto ignores `embedData` from Entries by default. To try it locally, add the DID of your Entries build to `DATA_VIEW_HOSTS` in [data-view-hosts.ts](../../../workers/dashboard/src/runtime/sandbox/data-view-hosts.ts). Build the dashboard with `VITE_DATA_VIEWS=1`.

Sign in and add each folder’s `dist/app.wbn`. Open Candidates and Shortlist once each to create their separate home files. Open Entries.

1. Choose Candidates. The first record says Iris Bell even though the entry says “Wrong name”. Press once to unlock, then press **Interview**. Each candidate has a separate answer line. Use **Open with…** to try Shortlist.
2. Press **Next entries**. The missing ID shows “Not found”. Choose Candidates for the role. Unlock it and press **Pause role**. The list shrinks to one line. The answer says “Paused: Engineer”.
3. Press **Next entries** again. The other author’s entry stays text only.

The author and agent IDs are fixtures. In an inbox, check the recorded author against the signed-in person’s own agent before calling `embedData` or `update`.
