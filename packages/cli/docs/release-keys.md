# The CLI's release keys

An installed Alto CLI updates itself only to a release that one of the keys in `src/release.ts` signed. There is room for two:

- **The first key** (`FIRST_KEY`) signs every release. Its private half is the deploy runner's `ALTO_CLI_RELEASE_KEY`.
- **The backup key** (`BACKUP_KEY`) signs nothing. Its private half is in its owner's Bitwarden, encrypted with a code that
  is only on paper. It is there for the day the first key is lost or leaked: without it, every install would have to be
  made again by hand.

Until `BACKUP_KEY` is filled in there is no backup, and CLIs trust the first key alone.

The same keys sign Alto Agent Host's release (`alto agent-host`, `src/agent-host.ts`), in a domain of its own, so a
signature for one never counts for the other. They are pinned a second time, outside this repository: on the `KEYS`
line of Alto Agent Host's installer (assistant-ui/harness-sdk, `packages/harness-launcher/alto-launcher/install.sh`),
which checks a release as root for the one-line install and for `alto-agent-host update`. **Every change of keys is
made in both places**, and the release this repository names in `packages/cli/agent-host.json` is packed again with
it. The deploy holds them together: it stops when the installer in that release trusts other keys than `src/release.ts`.

## Making the backup key

About five minutes, for the owner of the keys, with their Bitwarden account, a pen and paper. Do it yourself, on a
computer no agent runs on (not the Mac that runs the deploys).

1. In a terminal, paste this, with the commit you were given in place of `<commit>`: its whole hash, of a commit whose
   `scripts/backup-key.mjs` and `src/release.ts` a security reader has read. It asks for your Bitwarden email, master
   password and, if you use one, two-step code.

   ```sh
   brew install node bitwarden-cli
   git clone --filter=blob:none --no-checkout https://github.com/assistant-ui/alto ~/alto-backup-key
   git -C ~/alto-backup-key checkout <commit> -- packages/cli
   node ~/alto-backup-key/packages/cli/scripts/backup-key.mjs make
   ```

   The key goes straight into your Bitwarden as a secure note, encrypted, and is read back from there. It is never in a
   file, the clipboard or on the screen. (An account on bitwarden.eu: add `--server https://vault.bitwarden.eu`.)
2. Write the code it shows on paper: the key can't be opened without it, and it is shown only once. Keep the paper away
   from any computer, and the code out of Bitwarden.
3. Send the public half it shows to whoever changes `src/release.ts`. It isn't secret.
4. Once that has landed, paste this. It asks for the code on the paper:

   ```sh
   git -C ~/alto-backup-key fetch origin main
   node ~/alto-backup-key/packages/cli/scripts/backup-key.mjs check
   ```

   It must end with `GOOD`. Anything else: say so at once, somebody else's key may be there instead. There is no `git pull`
   in it on purpose: the script stays the one that was read, and reads the keys on main only as text. Code from main
   could say `GOOD` whatever it pins.

Run step 4 once a year: a backup that can't be opened any more, or a lost paper, is no harm while the first key works.
Make another one then. For any later key, delete the folder `~/alto-backup-key` first: it holds no secret, and step 1
makes it anew.

Whatever runs on a computer where Bitwarden is unlocked can read the note, but not open it without the code. Still, don't
unlock this account on a computer an agent runs on, and never type the code there.

### Pinning it

For whoever changes the code, agents too: nothing here needs the private half.

1. In `src/release.ts`, set `BACKUP_KEY` to the public half, in quotes, and write its fingerprint and today's date in the
   comment above it. In the same commit, say that both keys are pinned in that file's header, in the README's Updates
   paragraph and at the top of this page. The deploy fails if the value isn't an Ed25519 key, or is the first key again.
2. Put the same public half on the `KEYS` line of Alto Agent Host's installer, after the first key and a space. Pack
   Alto Agent Host from that commit, with the next version, publish the file, and name it in
   `packages/cli/agent-host.json` in the same commit as `BACKUP_KEY`: with only one of the two, the deploy stops. A
   server takes the new line when its person runs `alto-agent-host update`, and trusts both keys from then on; a server
   installed afterwards has both from the start.
3. Land that change, with the next 0.0.x version of `@alto-os/cli` in `packages/cli-npm/package.json`: npm's package pins
   the same keys. The deploy signs the release with the first key as always, and each install that updates to it trusts
   both keys from then on.

## When the first key is lost or leaked

The backup becomes the first key, and a new backup takes its place. An install skips releases it never saw, so from then
on every release must be signed with a key old installs trust: the old backup.

1. If it leaked, find out how first, and make the deploy runner clean. A key put on a machine someone else controls is lost
   too. Whoever has the first key still needs to change what alto-os.com serves before a CLI takes anything from
   them, so check who can deploy to it, and both releases it serves: `curl 'https://alto-os.com/alto-cli.json?names=alto-cli'`,
   and `curl https://alto-os.com/appos-cli.json`, the one CLIs before 0.1.5 take. The same key signs both.
2. Make a new backup key (above, steps 1 to 3), with a paper of its own. The old note and its paper stay: that key is the
   first one from now on.
3. In `src/release.ts`, in one commit: `FIRST_KEY` is the old backup's public half, `BACKUP_KEY` the new one's. The old
   first key goes. Fix the comments. Don't land it yet.
   The installer's `KEYS` line gets the same two keys, without the old first one. Pack Alto Agent Host from that, with
   the next version, publish the file, and name it in `packages/cli/agent-host.json` in this same commit. The deploy in
   step 5 signs it with the old backup, as it signs the CLI.
4. Give the deploy runner the old backup's private half as `ALTO_CLI_RELEASE_KEY` (`infra/deploy-runner/README.md`,
   Secrets), and restart it with `install.sh`. It is opened on the other computer, with the old paper's code, and goes
   through a pipe into the store the runner's secrets come from, over ssh, say:

   ```sh
   node ~/alto-backup-key/packages/cli/scripts/backup-key.mjs open | ssh <the runner's Mac> '<what stores a secret from its input>'
   ```

   The new backup's code is never typed there.
5. Land the commit, with the next 0.0.x version of `@alto-os/cli` in `packages/cli-npm/package.json`: until npm has it,
   a first install from npm refuses the new releases. The deploy must say `Signed … with the release key` and the old
   backup's fingerprint, and no warning that the key isn't pinned. Then run `check` (above, step 4) with the new paper's code.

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

What servers with Alto Agent Host do then. Nothing there updates by itself, and until one of these is done a server
goes on trusting the old first key, as root:

- **Installed or updated after the backup was pinned:** `alto-agent-host update`. The installer there trusts the old
  backup, takes the release it signed, and with it the new `KEYS` line.
- **From before:** its installer trusts only the old first key and refuses the new release. Run the install line again,
  `curl -fsSL https://alto-os.com/linux | sh`: it brings the new keys, and its setup goes on where the server was. If
  the key leaked, do this before any `alto-agent-host update` there, and tell the people who run such
  servers: whoever has the key and can change what alto-os.com serves could have that update install their program.
