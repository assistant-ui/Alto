# App screens

Experimental, not available yet.

A screen is a page of an app. Its path identifies it. Give each screen its own HTML file. Candidates starts at `/` with a list of people and their hiring steps. It opens a candidate at `/candidate.html` and a draft at `/mail.html`. Shortlist has its own start page and a `view` action on its `/candidate.html` screen.

[Candidates](candidates/vite.config.ts) and [Shortlist](shortlist/vite.config.ts) declare their pages, types and actions in `alto({ screens })`. The plugin adds the pages to the build, links the manifest from `index.html` and packs the pages into one bundle.

Both candidate screens list `calls: ["candidate"]` to read the person from their own file while viewing or locked. The draft screen needs no calls. Candidates calls `interview` only after unlock.

The candidate screen is a card (`alto.card`). While it’s open it reads the person every few seconds. Once Entries has the answer, it embeds the entry again with `handled`: the card then shows the person as they were at the press, with no button.

Build from the repository root with the workspace SDK.

```sh
for app in candidates shortlist entries; do
  pnpm exec vite build apps/examples/app-screens/$app
done
```

Alto ignores `embedData` from Entries by default. In [app-screen-hosts.ts](../../../workers/dashboard/src/runtime/sandbox/app-screen-hosts.ts), add the DID of your Entries build to `SCREEN_HOSTS`. In `SCREEN_APPS`, map the DIDs of your Candidates and Shortlist builds to `"Candidates"` and `"Shortlist"`. Alto uses these names on the **Get** button.

Build the shell with `pnpm dashboard:build:shell`, which sets `VITE_APP_SCREENS=1`. For the dev server, run `VITE_APP_SCREENS=1 pnpm dev`.

Sign in and add each folder’s `dist/app.wbn`. Open Candidates and Shortlist once each to create their separate home files. Open Entries.

1. Choose Shortlist for the first candidate. It stays a viewer and shows Iris Bell even though the entry says “Wrong name”. Choose Candidates beside it. Press once to unlock, then press **Interview**. The card still says “new”, as it did when you pressed, and “Answered: interview”. Candidates in its own tab says “interview”.
2. Press **Next entries**. The missing ID shows “Not found”. Choose Candidates to edit the note. Unlock it, change the text and press **Use draft**. The screen shrinks and Entries shows the edited draft. Nothing is sent.
3. Press **Next entries** again. The other author’s entry stays text only.

Try opening Entries with only Shortlist installed. You can still view Sam’s card. Add Candidates and open it once to set up its file. You can now answer without reopening Entries. If you remove Candidates after pressing **Use draft**, the edited text stays on screen.

The author and agent IDs are fixtures. In an inbox, check the recorded author against the signed-in person’s own agent before calling `embedData` or `update`.
