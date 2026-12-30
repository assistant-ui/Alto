# alto-cli

The Alto site serves the newest build, and an installed CLI updates itself to it, also when the version stays the same:
`alto update` says when the one you have was built.

## 0.1.6, built from Dec 27, 2026

- `alto drive ls` marks unsaved drafts `(draft)`. They have no path, also in `--json`: a path names only a saved file.
- `alto inbox` says which board it couldn't read, and why, and ends with an error. `alto board agent inbox` answers alike.
- Inside an agent's session, `alto agent` starts no agent for a mistaken command (one word, or a command's name).
- `alto sign app.wbn` writes `app.signed.wbn` beside it and leaves `app.wbn` as it is; to overwrite it as before, pass `--in-place`.
- The first `alto attach` in a terminal asks before it installs the Claude Code plugin and the `board` command, and
  elsewhere it installs nothing; `alto setup` installs them at any time.
- `alto secrets` says which names an upload set and removed, and stops when there is no secret to send; `--clear` removes
  them all.
- `alto drive`, `alto session`, `alto secrets`, `alto git-setup` and updates use https://alto-os.com, as everything else
  did. A computer signed in only at https://appos.assistant-ui.workers.dev goes on with that sign-in.
- `alto git-setup` changes only its own Git settings for the address and prints them; git signs in at alto-os.com too.
- `alto sign` and `alto publish` say what is wrong with an app's web app manifest: no link to it in `index.html`, no such
  file, or not JSON. They asked for `--build` or a `version` instead.
- `alto sign`, `pack`, `push` and `publish` take an `index.html` saved as UTF-16.
- `alto sign`, `pack`, `push` and `publish` skip a byte order mark at the start of a `.gitignore`, as git does. Windows
  PowerShell 5 and older Notepad write one when they save a file as UTF-8. Before, a rule on the file's first line was
  lost, and what it ignores was in the bundle, which everybody who opens the app can read.
- They also read brackets in a `.gitignore` as git does: a named class such as `[[:digit:]]`, a `]` first in a bracket
  (`z[]].txt`), and a range that runs backwards (`foo-[9-0].txt`), which stopped the pack with an error. A run of more
  than two stars is read as `**`, and a rule matches whatever the case, as git has it on a Mac and on Windows (`BUILD/`
  leaves out `build/`). Look at what a bundle packed before holds if your `.gitignore` has such rules.
- Packing a folder stops when the manifest's `alto.actors` or `alto.server` names a `main` that isn't in it. The
  deploy refused it before.
- `alto publish` says where to add a missing `version`, also when Vite or Next.js wrote the manifest.
