# Taking a file back to an earlier moment

For the worst case: a bug, a deploy or a mistake lost or broke a file's data in Alto's cloud. By hand, one file at a time, up to 30 days back: that is how long Cloudflare keeps a Durable Object's history. Nothing in Alto shows it, and no app, owner or agent on a file can do it (`restore.ts` says why). Anybody with a token that may deploy Alto's Workers can, an agent that may use one too.

## What to do

In an up-to-date Alto checkout with packages installed. Each command needs `CLOUDFLARE_API_TOKEN`, a token that may deploy Alto's Workers: on the owner's Mac, `~/.nomos/coordinator/bin/cloudflare node scripts/restore.mjs …` gives it one, once the owner approves the connection.

1. **Find the file:** `run` needs its app's DID and its id (`cloud-<Class>-<key>`). Its address in Alto, or its URL, gives both:

   ```sh
   node scripts/restore.mjs find "/<handle>/<folders>/<name>"
   ```

   **Check that it's the right one:** `name`, and `made`, when it was made. If the lost file is gone, a newer one of the same name may be there, or `plan` for `plan.pdf`. Then look in Trash.

   A file in Trash or an unsaved draft has no address. `find` then says its owner's user id, and their file tree has the file (`cf` takes a `CLOUDFLARE_API_TOKEN` too; on the owner's Mac put `nomos secret run ALTO_DEPLOY_CLOUDFLARE_TOKEN:CLOUDFLARE_API_TOKEN --` before it):

   ```sh
   umask 077; export CLOUDFLARE_ACCOUNT_ID=5c52327048f352f85fb041947c406ab4
   cf durable-objects export --worker appos-cloud --class Drive --name <owner's user id> -o drive.sqlite
   sqlite3 -readonly drive.sqlite "select app, id, name from files where (trashed is not null or draft is not null) and name like '%<part of its name>%'"
   rm drive.sqlite
   ```
2. **Find the moment,** just before the damage. Worker logs go back 7 days: search `appos-cloud` for the app's DID and `upgraded`, `actor-trashed` or `runner-error`. If a deploy did it, take the minute before.
3. **Ask the owner,** and have everyone close the file, or their page may send its newer changes again. **Everything written since that moment goes.**
4. **Restore,** the same way:

   ```sh
   node scripts/restore.mjs run "<app DID>" cloud-<Class>-<key> 2026-12-20T17:30:00Z
   ```

   It shows the file and asks you to type its id and the time. It takes about 8 seconds, and for 2 to 3 of them the file answers nobody. Keep the id it prints.
5. **Look at the file.** If it isn't right, `undo` and take another time.

- **The way back,** for 30 days: `node scripts/restore.mjs undo <id>` makes the file what it was just before. What was written after the restore goes.
- **Only a few rows are lost, and the newer ones matter?** Restore, copy the lost ones out of the app, `undo`, and put them back by hand. There is no way to look without restoring: Cloudflare's export of the file (`cf durable-objects export`) has Alto's own rows and none of the app's.
- **It breaks off:** the file is shut, or will be the next time it starts. `node scripts/restore.mjs finish <id>` goes on; `cancel <id>` gives up one that hasn't rewound the file yet, and says so when it is too late. Only one restore runs at a time.
- **It says nothing was changed:** the file is open again as it was.
- **The last deploy changed the restore itself:** wait 10 minutes, since a file may still start on the version before.

## What comes back

| | after a restore |
| --- | --- |
| **The app's data and its schedules** | As they were then. Schedules due since run at once, so a reminder or an email can go out twice. |
| **Sign-ins the app keeps in the file** | As they were then. One ended since may need doing again; one made since is gone from the file, and still valid at its provider. |
| **Whose the file is, and who may open it:** people, links, invites, agents, open to the web, webhook URL, connections | **As now.** Someone removed since stays out. |
| **Rights the app keeps in its own data** | As they were then: Alto can't tell them from other data. Example: a name an agent session had in Inbox and its owner took back returns. Take it away again. |
| **What a person has in the file for themselves alone** (`SKIPPED` in `fork-copy.ts` says what that is, and which apps have some today) | As it was then, for everybody the file knows now. Of somebody whose account was deleted since, nothing: their rows go before the restore is done (`restore-forgot`, with how many). In Forge each device then sends what it still has, so nothing newer is lost there; what somebody committed or discarded since that moment can be back among their uncommitted changes, once. |
| **Name, folder, Trash** | As now. |
| **The app's build** | The one of that moment, or the last one if that was pruned. It then updates as any file does, and `onUpgrade` runs again. |
| **Attachments** | **Not brought back.** One deleted since is listed, and reading it fails. One replaced since may show its newer content. One added since isn't listed, and stays in `appos-blobs` until the file is deleted for good: `undo` needs it. |
| **A file deleted for good** | Can't be brought back. |
| **Other files, other services** | What the app wrote elsewhere stays. |

## In the logs

`restore-started`, `restore-rewound`, `restore-access-back`, for a file with private tables `restore-forgot`, `restore-done`. Between the second and the third the file has the old list of who may open it, and answers nobody. If the bucket takes over a second to answer the file as it starts then, or fails (`restore-shut-unread`), the file opens with the old list until the bucket answers or the restore is done. Both cut off whoever got in, but what they wrote stays: look for it. The record, `restores/<id>.json` in `appos-blobs`, stays: `undo` needs it.

**Expect error lines while a restore or undo runs,** for a few seconds, from that file and from the entry in front of it (AppEntry, which names no file): "A critical section within this Durable Object awaited a Promise that apparently will never complete", "The LiveWorker restarted; try again.", and answers with 503. They are the file ending itself on purpose, and none of the calls cut off by the first one ran. At any other time the first one is a real error, of ours or of an app whose own code hangs. The other two also come from ordinary restarts and deploys (`runner-cut`, `facet-restarted`; `runner-reset.ts` says when): look into them only if they go on.

## Rehearsed, Dec 24, 2026

- **In production,** on a made-up Stickies file: three notes, then one overwritten, two removed and one added. `run` to 21 seconds before the damage gave back exactly what was there, and `undo` exactly the damaged state. 8 and 7 seconds each; the file failed or was shut for 2.5 and 2 seconds; the old list was in it for 122 and 99 ms.
- **In a Worker of its own,** deleted since, with a second person, attachments, a schedule, WebSockets and a CLI's sign-in under way: the person removed since never got in, also with a restore held half done for 20 seconds, and the rest was as in the table.
- **On a local cloud, Dec 28, 2026,** with the file's earlier database files put in place by hand where Cloudflare would rewind it: a file with private tables, one account deleted since and one person taken off. The deleted one's rows stayed gone, and neither the file nor the app's store knew them anew; the others' came back.
- **Not tried:** a moment more than a few minutes back, a large file, a file with an app's sign-in in it, and people at it in Alto's page.
