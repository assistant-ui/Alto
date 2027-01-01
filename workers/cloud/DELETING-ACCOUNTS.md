# Deleting an account

**Until both are done on the real cloud with our own test accounts, delete no account that owns a shared file (the plan
says `USED BY`; plan again right before, they can share until the lock): a deletion that passes a shared file on, and a
restore of a handed-over file (RESTORE.md).
Whoever does them takes this paragraph out.**

Someone asks, by email to privacy@assistant-ui.com, for their Alto account to be deleted. An operator does it with
`scripts/account.mjs`, which talks to the cloud's `Operator` entrypoint (`operator.ts`). It needs
`CLOUDFLARE_API_TOKEN`, a token that may deploy Alto's Workers: on the owner's Mac,
`~/.nomos/coordinator/bin/cloudflare node scripts/account.mjs …` gives it one, once the owner approves the connection. Add `--local` to try it on the cloud `pnpm dev` runs.

GDPR gives us one month from the request to act, and the wait is 30 days: ask the script the day the email comes, and
delete on the day it is due. `node scripts/account.mjs due` lists the dates; nothing runs by itself.

Tried so far: on December 24, 2026, a whole run on a local cloud, from `ask` to after the deletion, with the dates set back
and GitHub faked. Afterwards only a file left out with `--skip` still named the person. A provider that refuses to end a
sign-in and attachments that can't be deleted, together, were tried with stand-ins for both. Not tried yet: a deletion on
the real cloud, ending a real Google sign-in, an app's own token being refused.

## The day they ask

1. `node scripts/account.mjs plan <email>`: a dry run. It says whose account it is and lists what would be deleted, and
   changes nothing. File names show only with `--names`; leave it out unless you need them.
2. Check it is them: the request comes from the address the plan shows, confirmed. If it shows another, they write from
   that one. If they can't, stop: it may be someone else's account.
3. Answer them: the date it happens, that they can cancel until then, that a file with an editor on it is not deleted but
   goes to who took it over, else to an editor who can take it: those they added by name first, then those who joined by a
   link, longest on it first (the plan says to whom: `GOES TO @…`, with `WHO JOINED BY A LINK` for one they never named), that
   any other file they shared goes for everyone on it, with the connections others added there, that they can pick somebody else or have it deleted instead
   (Settings, Accounts, Close account), and to save what they want to keep. Ask whether the sign-in account goes too (it also
   opens assistant-ui's other products). If the plan shows apps: that they leave the store but are not deleted. If it shows
   a key they share: who should own it from then on. If they name nobody, those they shared it with go on signing the
   app's builds, and nobody can share, move or remove the key.
4. `node scripts/account.mjs ask <email> --from=<the address they wrote from>` (with `--pass=<app DID>=@<handle>` for each
   key they pass on; ask again with others while it waits, and those count): starts the 30 days. Nothing changes for them
   until then. `cancel` stops it.

## 30 days later

5. `node scripts/account.mjs plan <email>` again: each shared file says whom it goes to, `ACCEPTED` when that person took it
   over and their day's wait isn't over. One "waiting to be handed over" goes to the longest editor all the same.
   `node scripts/account.mjs lock <id>`: they can't use Alto any more, nor can agents and computers they let in. Wait 70
   minutes, until no token from before is good.
6. `node scripts/account.mjs delete <id>` (with `--unlist` if they publish apps; with `--abuse` only if we close the account
   ourselves for breaking our terms: then no file of theirs passes to somebody on it, and the record says so from then on,
   also for later runs without it): shows the plan, asks for the address the request came from, and deletes. With
   `--lines=<file>` it also writes which shared file went to whom, and nothing else, into a file of yours: that is kept
   nowhere else. What else it did, and what `FAILED`, it only prints. Delete
   that file once the deletion is verified (its last run ends without `FAILED`, step 7 is done), 30 days after it at most. A line
   `NOT DELETED, it is @…'s now` is a file that passed to somebody on it: an editor who can't take it (closing, full, 50 files
   of that app) or once declined it is left out, and with none left it is deleted. If it stops, or a line says `FAILED`, run it again: it goes on from what is left. It ends
   only when every app's store was asked again and has nothing of them. What fails each time, for good, can be left out:
   `--skip="<its name, as the line has it>"`. It may go on naming them: look at it first, tell them, and the record keeps
   its name. Their own data in the account still goes. Once it is deleted by hand, and they were told what step 7 lists:
   `told <id> --gone`. Until then the record stays, past its 6 months too.
7. Read the list under `NOT ENDED THERE`, at the end: sign-ins whose provider (GitHub, their Atmosphere server, Google, a
   server they added) didn't say it ended them, or where a run stopped before anyone knew. Tell the person to remove Alto
   there. The record keeps the list, of every run: `due` shows it again. Once the account is deleted and
   they were told, `told <id>` empties it.
8. The sign-in account, if it goes too: the accounts dashboard, People, the person, Delete account. It refuses while they
   are the only owner of an organization with other members or projects. Until then a device of theirs may still be signed
   in: Alto stays shut to it.
9. Error cases that name them: search our error tracker for their handle and id, and remove those.
10. Tell them it is done.

If they kept the sign-in account and want to use Alto again later: `node scripts/account.mjs reopen <id>`. They start empty.

## What it deletes

Their files, in Trash or not, with attachments, invites, connections and the Google sign-ins in them (ended at Google when
it answers); their GitHub, Atmosphere and server connections (the same); AI key and spending; agent sessions, in Trash too,
their logs, and agent hosts; webhook relays; notices, invites and push devices; their handle in other people's notices of an admin's change; the file tree, Home, email, name, picture
and Discord link; in each app, which id it knew them by and the hosts they allowed. They leave other people's files, which
forget their name and picture. What they had in one for themselves alone, which nobody else on it could see, is deleted
there, also in files they had left and in Trash; which tables that is, says `SKIPPED` in `fork-copy.ts`. So does
which apps have some today, and what is only in the person's own browser: read it before you answer somebody about it. If a restore brings such rows back later, they go before it is done. A log line
`private-left-error` names an app whose table couldn't be done, and `restore-forget-error` a restore that deleted nobody's
because it didn't know the file's owner: look at that one by hand. A key Mint holds for an app of theirs is deleted when nobody else signs with it; else it
passes to the one they named, or stays with those it is shared with, and has no owner.

## What stays

Each of these must be in the privacy policy too (workers/dashboard/explore/legal/privacy.md): in "How long we keep it", with its
reason in "Why we use it", and in "Who else gets it" when someone else is told of it. So must an entry's exceptions.
Whoever adds a kind of data searches the policy for "error reports" and decides at each hit whether it belongs there too.
And whoever writes a person's handle or name into somebody else's Inbox takes it out again in `forgetSender` (files/sharing/inbox.ts).

- What they wrote in other people's files, but for what only they could see there (above). It is the files' owners'. The plan counts these files.
  A file they handed over is its new owner's, and so is one that passed to an editor as the account was deleted: it keeps
  nothing of theirs but what they wrote in it (tried Dec 29, 2026: no row of such a file names them).
- What an app sent elsewhere, and copies others made of their files.
- Apps they published, out of the store but not deleted: other people's files run on them. The store keeps the account's
  id and their notes on each build.
- A handle an app was made under: it leads to that app for good. Of any other only a hash stays, so nobody else ever gets
  it: old links may name it. (The hash is made with the cloud's first sealing secret, `SECRETS.md`: without that, these names are free again.)
- Server logs, 7 days. Cloudflare's recovery history, up to 30 days. The sign-in database's at Neon, about two weeks: a
  daily snapshot is kept for 14 days.
- Our emails with them, the request itself too, for as long as we need them.
- The operator's file of which shared file went to whom (`--lines`), and nothing else in it: until the deletion is verified,
  30 days at most.
- What is taken out of our error tracker or our email stays in the encrypted backups at Backblaze for more than a year:
  12 monthly ones, and 60 days after they go.
- If the sign-in account goes too: its id and the date, in the sign-in site's staff log and list of events, for good.
- Link files with no owner: nothing says whose they are. Whoever has the link can empty one; it goes after 90 days unopened.
- Files on a host of their own.
- An agent session beyond their newest 100, if it was made before Dec 22, 2026: the account kept no list of those.
- Which Alto accounts their Discord account let in, for 30 days after it last did (discord.ts ACCOUNTS, sweep).
- What Alto's admins changed about who a file or an app's key is shared with (admin-changes.ts): the Alto IDs of its owner,
  the person and the admin, when, and the reason the admin typed, without the handles in it, for good. No file's name. The owner's
  notice of it stays too, and says "someone" in place of their handle.
- The account's id with the dates, who ran this and whether we closed it ourselves (`--abuse`), so a restored object can be
  found and deleted again: 6 months from when it was deleted, then the hourly cleanup removes it (closing.ts KEEP_MS). One that still names something stays until that
  is done: sign-ins that weren't ended (`told <id>`), or what was left out with `--skip` (`told <id> --gone`, once that is
  deleted by hand).
