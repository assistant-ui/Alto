# Taking a file back to an earlier moment

For whoever runs Alto Cloud, by hand, for the worst case: a bug, a deploy or a mistake lost or broke a file's data. One file at a time, up to 30 days back. Nothing in Alto shows it, and no app, owner or agent on a file can do it: `restore.ts` says why. Anybody with our Cloudflare login can, an agent on a computer that has it too.

**Rehearsed on Dec 24, 2026** on Cloudflare, in a Worker of its own with made-up data (below). Not yet used on a file in production.

## 1. Find the file and the moment

You need the app's DID, the file's id (`cloud-<Class>-<key>`) and a time just before the damage, with its zone. The `files` table in an export of its owner's `Drive` object (named by their user id) has each file's `app`, `id` and name. Worker logs go back 7 days: search `appos-cloud` for the app's DID and `actor-trashed`, `upgraded` or `runner-error`. If a deploy did it, take the moment before that deploy.

Often a few lost rows are all that is missing. Look first (`cf` 1.2.0 or later): this touches nothing and doesn't wake the file.

```sh
umask 077; mkdir look && cd look
NAME=$(printf 'room\n%s\n%s\n%s' "<app DID>" "<Class>" "<key>")
cf durable-objects export --worker appos-cloud --class AppRunner --name "$NAME" --timestamp 2026-12-20T17:30:00Z -o then.sqlite
```

The app's own tables are in a second database inside the object. If the export has only Alto's tables, it can't show the app's data; that says nothing about a restore. It is someone's private file: ask its owner first when you can, and delete the folder when you are done.

## 2. Restore

Not in the 10 minutes after a deploy of the cloud: a file may still start on the version before it.

Tell the owner: **everything written to the file since then goes.** Ask everyone to close it, or their page may send its newer changes again.

```sh
node scripts/restore.mjs run "<app DID>" cloud-<Class>-<key> 2026-12-20T17:30:00Z
```

It shows the file and asks you to type its id and the time. Keep the id it prints. The file must have been made at least a minute before that time, and a copy finished.

For a few seconds the file is shut: everyone gets "Alto is restoring this file", its schedules wait, and what was connected is cut off. Only one restore runs at a time.

- **The way back,** for 30 days: `node scripts/restore.mjs undo <id>` makes the file what it was just before the restore. What was written after the restore goes.
- **If it breaks off,** the file is shut, or will be the next time it starts. `node scripts/restore.mjs finish <id>` goes on from there. If the file isn't rewound yet, `node scripts/restore.mjs cancel <id>` gives it up instead, and says so when it is too late. No other restore begins before one of the two.
- **If it says nothing was changed,** the file is open again as it was. Try again, or another time.

The logs have `restore-started`, `restore-rewound`, `restore-access-back` and `restore-done`. Between the second and the third the file has the old list of who may open it, and answers nobody. If the bucket takes over a second to answer the file as it starts then, or fails (`restore-shut-unread`), the file opens with the old list until the bucket answers, or the restore is done. Both cut off whoever got in, but what they wrote stays: look for it. The restore needs the same bucket, so wait until it answers, and run `finish`. The record, `restores/<id>.json` in `appos-blobs`, stays: `undo` needs it.

## What it does and doesn't bring back

| | after a restore |
| --- | --- |
| **The app's data, its schedules, sign-ins the app keeps in the file** | As they were then. Schedules due since run at once, so a reminder or an email can go out twice. A sign-in ended since may need doing again. |
| **Who may open the file:** people, links, invites, agents, open to the web, webhook URL, connections | As now. Someone removed since stays out. The app's `onAccess` hears what its data doesn't know. |
| **Rights the app keeps in its own data** | As they were then, too: Alto can't tell them from other data. Example: a name an agent session had on the Board and its owner took back returns. Take it away again. |
| **Name, folder, Trash** | As now. |
| **The app's build** | The one of that moment, or the last one if that was pruned. It then updates as any file does, and `onUpgrade` runs again. |
| **Attachments** | Not brought back. One deleted since is still gone: the app lists it, and reading it fails ("An attachment part is missing"). One replaced since may show its newer content. One added since stays in `appos-blobs` until the file is deleted for good, where the file doesn't name it, under the prefix `run` prints as `attachments`: `undo` needs it. |
| **A file deleted for good** | Can't be brought back with this. |
| **Other files, other services** | An app that wrote to another file, GitHub or a mailbox doesn't take that back. |

## The rehearsal

On Dec 24, 2026, as `alto-restore-rehearsal`: this Worker's code with its own Durable Objects and bucket, no address and no secret, deleted afterwards. A small app with text, attachments, a schedule and a WebSocket; an owner and a second person, removed after the moment restored to. Both kept asking for the file, and dialing its WebSocket, several times a second. What was seen:

- **The app's own data goes back with the rest**, and `undo` brings the later state back. Three runs, one through `scripts/restore.mjs`.
- **The gap**, from `restore-rewound` to `restore-access-back`: 50, 71 and 67 ms. The file was shut for about 2 seconds in all.
- **The second person never got in**, by request or WebSocket, also with the restore broken off for 20 seconds with the old list in the file.
- **The owner's WebSocket** was cut, and opened again as the restore was done.
- **At the moment of the rewind**, requests already waiting at the file failed once with Cloudflare's "A critical section within this Durable Object awaited a Promise that apparently will never complete". That is the object ending itself on purpose, and nothing hangs: it answered again 0.8 seconds later. None of such a call ran, so it can be made again.
- **A CLI's device sign-in**, approved before, heard `authorization_pending` and got its tokens right after.
- A second restore was refused, naming the first. So were a time before the file was made, and a file deleted for good.
- **R2's conditional writes**: of 20 at once, one was stored, 10 times out of 10, with `If-None-Match: *` and with `If-Match`; one with an old etag never.

Not seen: a file in production, opened in Alto's own page by people who signed in. To do it again after a change here, use a Worker and bucket of its own the same way, never `appos-cloud`.
