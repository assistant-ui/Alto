# Web apps as files

You built a guest counter for a festival. You open it at the north door and send Jo the app for the south door. You’ve counted twelve guests. Jo’s screen says zero.

You each have **the app**. To count together, [invite Jo to **the file**](02-apps-and-files/03-sharing.md) for this festival.

## Two doors, one file

You open *Festival*. Jo starts a *Practice* file. Add a guest at each door, then see what changes when Jo opens *Festival* instead.

<!-- arrivals-example -->

| What Jo gets | Jo opens | If Jo adds a guest |
| --- | --- | --- |
| App only | Practice | Only the practice count changes. |
| Editor access | Festival | Both doors see the new total. |
| Viewer access | Festival | The counter refuses the change. |

Jo still owns *Practice*. Jo can edit one festival and only read another. Open a different file in [Library](02-apps-and-files/02-files-and-drafts.md) to switch.

## Where the count lives

A **host** such as Alto cloud runs the counter’s backend, a **LiveWorker**, for each file. Each event has its own SQLite database and members. You can run the same code at a hundred festivals without setting up a login service or separating events in a shared table.

The host identifies each person and supplies their role in the open file. **Your worker checks that role before writing.** Hiding the button for viewers helps, but an old tab or a connected agent can still send a request.

The [basic counter](07-app-development/03-live-files.md) reads the latest total on refresh. [Statewire](07-app-development/04-statewire.md) pushes changes to both screens as they happen, like the example above.

## An app is a file

A [web bundle](#/file-format) (`.wbn`) holds pages, assets and any worker code. The [manifest](07-app-development/01-manifest.md) describes how to start the app and what it can open.

Alto checks a signed bundle against its app identity, called a **DID**. That’s how it recognizes an [update](06-developer-tools/03-distribute.md). Two apps called *Counter* can have different identities.

- To give Jo a new **Undo** button, [send the updated app](02-apps-and-files/06-send-an-app.md).
- To let Jo count guests, give Jo **Editor** access to *Festival*.
- To keep a record of tonight’s count, [export a snapshot](02-apps-and-files/04-copies-and-trash.md#export-data-zip). Later arrivals won’t appear there.

## Who do you rely on?

The app author can distribute a counter without running a festival service. You still depend on the file’s host and any outside services the app uses.

Each app runs on its own origin in a browser sandbox. The **shell**, the Alto interface around the app, handles requests such as access to the microphone. A signature identifies a release. An app can still read what you give it and send data elsewhere. Review the publisher and [app permissions](03-ai-and-agents/02-app-permissions.md).
