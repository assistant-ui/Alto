# The CLI's release keys

An installed Alto CLI updates itself only to a release that one of the keys in `src/release.ts` signed. There is room for two:

- **The first key** (`FIRST_KEY`) signs every release. Its private half is the deploy runner's `ALTO_CLI_RELEASE_KEY`.
- **The backup key** (`BACKUP_KEY`) signs nothing. Its private half is offline. It is there for the day the first key is
  lost or leaked: without it, every install would have to be made again by hand.

Until `BACKUP_KEY` is filled in there is no backup, and CLIs trust the first key alone.

## Making the backup key

Do this yourself, on a computer no agent runs on (not the Mac that runs the deploys), with 1Password's `op` signed in to
your own account. Use a vault that no service account and no agent can read.

1. In a checkout of this repo, make the key. Its private half goes straight into 1Password and never to a file:

   ```sh
   cd packages/cli
   node scripts/backup-key.mjs make | op document create - --vault Private \
     --title "Alto CLI backup release key" --file-name alto-cli-backup.pem
   ```

   The terminal shows the public half and its fingerprint. Neither is secret.
2. In `src/release.ts`, set `BACKUP_KEY` to the public half, in quotes, and write its fingerprint and today's date in the
   comment above it. In the same commit, say that both keys are pinned in that file's header, in the README's Updates
   paragraph and at the top of this page. The deploy fails if the value isn't an Ed25519 key, or is the first key again.
3. Check that what 1Password holds is what the file pins:

   ```sh
   op document get "Alto CLI backup release key" --vault Private | node scripts/backup-key.mjs check
   ```

   It must end with `src/release.ts pins this key.`
4. Land that change, with the next 0.0.x version of `@alto-os/cli` in `packages/cli-npm/package.json`: npm's package pins
   the same keys. The deploy signs the release with the first key as always, and each install that updates to it trusts
   both keys from then on.
5. Keep a second copy away from 1Password (a USB stick in a safe, say), in case the account is lost.

## When the first key is lost or leaked

The backup becomes the first key, and a new backup takes its place. An install skips releases it never saw, so from then
on every release must be signed with a key old installs trust: the old backup.

1. If it leaked, find out how first, and make the deploy runner clean. A key put on a machine someone else controls is lost
   too. Whoever has the first key still needs to change what alto-os.com serves before a CLI takes anything from
   them, so check who can deploy to it, and both releases it serves: `curl 'https://alto-os.com/alto-cli.json?names=alto-cli'`,
   and `curl https://alto-os.com/appos-cli.json`, the one CLIs before 0.1.5 take. The same key signs both.
2. Make a new backup key (above, steps 1 and 5, with another title).
3. In `src/release.ts`, in one commit: `FIRST_KEY` is the old backup's public half, `BACKUP_KEY` the new one's. The old
   first key goes. Fix the comments. Don't land it yet.
4. Give the deploy runner the old backup's private half as `ALTO_CLI_RELEASE_KEY` (`infra/deploy-runner/README.md`,
   Secrets), and restart it with `install.sh`.
5. Land the commit, with the next 0.0.x version of `@alto-os/cli` in `packages/cli-npm/package.json`: until npm has it,
   a first install from npm refuses the new releases. The deploy must say `Signed … with the release key` and the old
   backup's fingerprint, and no warning that the key isn't pinned.

What installs do then:

- **With both keys:** they take that release on their next check (hourly, when the CLI is used). After it they no longer
  trust the old first key. Until it, they still do.
- **From before the backup was pinned:** they trust only the old first key, so they refuse it and stay as they are. If the
  key was only lost, that is harmless; if it leaked, they keep trusting it. They are installed again, the way they were
  installed (npm refuses the other way beside it, `EEXIST`):
  - from npm: `npm i -g @alto-os/cli`. The next `alto` command sees that the package brings other keys and installs the
    release anew (`packages/cli-npm/src/alto.ts`).
  - from the site's URL: `npm i -g --allow-remote=all 'https://alto-os.com/alto-cli.tgz'`.
- **With `ALTO_AUTO_UPDATE=0`:** the same as the above, once somebody runs `alto update`.
