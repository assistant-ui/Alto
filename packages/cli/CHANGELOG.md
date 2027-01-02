# alto-cli

The Alto site serves the newest build, and an installed CLI updates itself to it, also when the version stays the same:
`alto update` says when the one you have was built.

## 0.1.6, built from Dec 27, 2026

- `alto logout` also ends this computer's access to files and inboxes, and disconnects its agent from your agent
  sessions, which it names. With a host's URL it ends every sign-in kept for that host: each app's, and the ones for host
  actions and agent sessions. Without a URL it does so for every host. On a personal host, the URL of one app's file ends
  only that app's. It says so when something couldn't be ended, and where to end it.
- A flag that takes a value, such as `--board`, is refused when it gets none, and nothing runs.
- `--help` after an `alto inbox` command shows that command's part, and after a group such as `step` the commands in it.
- `alto inbox events --since` is refused more than 500 events back: `alto inbox log <KEY>` says what a task went through.
- `alto board` is gone: `alto inbox <command>` is the one name, and `alto headers inbox` prints the headers.
- `alto setup` no longer adds a `board` command, and the one it added before is removed: say `alto inbox <command>`. Its
  `--no-plugin` and `--no-shim` are gone.
- `alto inbox place` takes a message and a task, and nothing else. For new work, run `alto inbox add '<title>'` first and
  place the message on that task. `--new`, `--with`, `--alone`, `--text`, `--session` and `--back` are gone.
- Your own private Triage list is gone from the CLI: `alto inbox triage` lists what waits in your inboxes, and
  `triage add`, `attach`, `detach` and `remove` and the name `alto board inbox` are gone. To send a file, use
  `alto inbox reply <KEY> '<text>' --attach <path>`. `alto inbox workspace attach` and `detach` connect your workspace.
- `alto inbox agent adopt` is gone: `alto inbox agent assign <KEY> <agent>` gives a task to another agent. `agent name`
  and `session move` are gone too; a message in a session stays there.
- `alto inbox routing set '<text>' --board <PREFIX>` sets an inbox's rule. The prefix no longer goes before the text.
- `alto board install` and `alto board dev-server` are gone: `alto setup --codex` and `alto setup --antigravity` install
  the plugins.
- Messages can't be forwarded to an agent any more, as in Inbox.
- `alto inbox attachment get` saves the files on your owner's signed messages again: it refused each as changed. It also
  saves files over 1 MB again, and says when no signed message vouches for one.
- `alto inbox attachment get <id>` finds files in inboxes linked by your workspace even when they aren't attached
  on this machine, with or without `--board <PREFIX>`.
- A write whose answer was lost, because an inbox restarted or the line broke, is sent again and done once.
- `alto inbox reply` is the inboxes' own command now. A message's id is found in every inbox, however old it is, and the
  reply goes to that one alone. `--reply-to` names the message a reply on a task answers.
- `alto inbox place` finds a message however old it is.
- `alto inbox find <message id>` says where a message is.
- Signed out, an inbox command says how to sign in again. It said that no inbox can be reached.
- While your workspace can't be reached, commands go to the inboxes attached on this computer.
- `alto inbox run start` and `agent list` and `assign` are the inboxes' own commands now, with the same answers.
- `alto inbox members --json`, `presence --json` and `agent list --json` answer one list with an entry per inbox. With
  several inboxes they failed with a JSON error.
- The alto plugin has the inbox channel in it: `alto agent --channels` needs no second plugin, and a Mac whose managed
  settings allow `alto@alto` as a channel starts it without a confirmation. `INBOX_CHANNEL=on` turns it on for a run
  (it was `BOARD_CHANNEL`).
- A named agent whose environment has its name in `ALTO_AGENT` and `BOARD_AGENT` follows the boards through this CLI.
- `alto inbox project`, and `alto inbox workspace export`, `import`, `compare` and `moved`, are gone, as projects and a
  workspace's move to another host are gone from Inbox. A task moved to another inbox keeps its category.
- If an inbox replies with `claimed_by_other`, the CLI says to work on something else.
- The retired top-level commands `takeover`, `release`, `assign` and `review` no longer select an inbox by task key.
  `alto agent assign` still does.
- A session is open or ended: `alto inbox session wrap` and the time box (`--minutes`) are gone.
- `alto inbox session start`, `say`, `rename`, `doc`, `attach`, `detach`, `reopen` and `end` are tools of your
  workspace, as the board's commands are: `--help` on each says what it takes. The notes are written with
  `--text-file <path|->` or `--text` (they were `--set-file` and `--set`), and `rename` names a session with
  `--session` alone. They no longer ask any board, so one that is down doesn't stop them.
- A command line that a tool doesn't take is answered with that tool's help, for every attached app.
- A file whose host restarts is asked again for a few seconds, and a write whose answer was lost says that it may have
  happened.
- `alto inbox <command>` runs what `alto board <command>` does. `alto inbox` alone still lists what waits on the agent.
- What came in and is on no task yet is called Triage: `alto board triage` lists it, and `alto board thread TRIAGE` shows
  the board's, and `--board TRIAGE` names your workspace. It was called Inbox; `INBOX` goes on working.
- `alto push`, `alto secrets` (including its request to Mint without `--key`) and the Git credential helper show why
  a connection failed. So do checks of update feeds and DID documents. When Node gives no message for the cause,
  the CLI shows its error code, such as `ECONNREFUSED`.
- `alto pack`, `sign`, `push`, `publish` and `dev` stop for a site built for a sub-path, such as `/repo/` on GitHub
  Pages: they name the path that `index.html` loads, and say to build the site with `/` as its base path. `alto dev`
  keeps the last good build and goes on watching. Any other script or stylesheet that a page loads and the bundle
  doesn't have is named, and the command goes on: one whose name has another case, one in `node_modules`, or the tag of
  Vercel's analytics. Before, nothing was said, and the app could open as a blank page. The pack reads HTML
  character references in script and stylesheet paths once, so `src="/R&amp;D/a.js"` finds `/R&D/a.js` in the bundle.
- `alto board antigravity --headless` prints a long answer whole. Now and then a Korean letter or an emoji in it came out
  as `�`. The same is fixed in what the CLI reads from Codex and other programs.
- A command the CLI prints to run or paste has its addresses, names, ids and paths in single quotes where a shell would
  read them as more than one plain word. On a personal host, `alto login` is named with the app's address there.
- If a board's saved address needs a sign-in, `alto connect` now names it in the `alto login` command.
  It could name the site's other address, where the file lookup had already succeeded.
- `alto attach` and `alto connect` take a board or file named by the site's other address (https://alto-os.com or
  https://appos.assistant-ui.workers.dev) for the one attached here: it stays attached, at the address it has. They
  said that another board has its prefix, or another file its name. `alto board workspace` and `alto board dates` said
  it of a board too, and what followed a date there didn't move with it.
- With no board attached, `alto agent` takes the whole line the Board's "Connect an agent" dialog shows
  (`alto attach '<url>' && alto agent`, with `--pair <code>` too). It said "That isn't a URL" of it.
- `alto agent --codex --print-command` and `--antigravity --print-command` print `alto board codex …` and
  `alto board antigravity …`. They printed `board …`, a command that isn't on every machine.
- `alto board antigravity --headless` lets its agent run the commands a task is worked with, as `alto board …`,
  `board …` and, for `events`, `inbox`, `dismiss` and `agent adopt`, `alto …`. Other commands need settings of your own
  (`--settings`). Antigravity refused every `alto` one, also the first it is told to run,
  `alto board antigravity listen`, which brings it the board's events.
- That agent can also write a session's notes, end a session, open a message's file and finish a task with review steps.
  Its events name a form of each command it can run.
- `alto board session doc --set '<notes>' --base <rev>` takes the notes in the command, beside `--set-file`.
- `alto board attachment get <id> --temp` downloads a file into a new temporary folder, as `file` with its ending (none
  for a kind it doesn't know). It stays there until the system clears its temporary folder.
- A command saves a file only when it is asked for one (`alto board attachment get`, `alto <app> file`); when the answer
  to another carries a file, it writes nothing and says so. Without `--out`, a picture, sound, film, PDF, CSV or zip
  keeps its name, and any other file is saved as `file`, with its ending where it is a text's or a
  document's; the CLI says the name it was sent under.
- `alto board session doc --edit-section` changes only that section of the notes. Before, it took a `#` line in a code
  block for a heading, so an edit could cut the block apart or drop the sections after it, and two or more empty lines
  became one anywhere in the notes. What an edit dropped is still in the revision before it (`--rev`). When a code block
  seems to lack its end, it writes nothing and names the lines: close it and write the notes whole with `--set-file`.
  When it replaces a line that looks like a heading as high as the section's, it says so, with the commands that show and
  restore the revision before (in `--json`: `replaced`).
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
  than two stars is read as `**`. Git minds the case of a rule on Linux and not on a Mac or on Windows, so a file stays
  out when either reading ignores it: `BUILD/` leaves out `build/`, and a `!` rule brings a file back only when it
  matches the name's case. A line with a bracket that never closes, or with a `[:name:]` git doesn't know, stops the
  pack with its line number: git ignores nothing by such a line. Look at what a bundle packed before holds if your
  `.gitignore` has such rules.
- `alto sign`, `pack`, `push`, `publish` and `dev` leave out more of what a name says holds keys or secrets, whatever a `.gitignore` says: a private key
  (`*.p8` too), a password store or list (`*.kdbx`, `htpasswd`), an environment file (`env.local`, `*.env`), a file
  or a folder named for secrets or credentials (`secrets.yaml`, `credentials`, `*.secrets.json`), a cloud account's or
  a service account's keys (`accessKeys.csv`, `rootkey.csv`, `serviceAccountKey.json`, `*-firebase-adminsdk-*.json`,
  `client_secret_*.json`), `kubeconfig`, `*.tfstate`, `*.tfvars`, and a copy of any of them (`.bak`, `.old`, `.orig`).
  A file that holds a private key stays out whatever its name: a net, not a promise. A folder called `secrets` or
  `credentials` stays out whole from every folder you name yourself, a `dist` too: rename it if the app needs it. In
  an output that its own build packs (`alto()`, `withAlto`) or that `alto` finds, its name doesn't count, and a line
  says that it went in. A file whose name may say a secret and
  that an app may ship on purpose goes in and is named: `token.json`, `auth.json`, `*.asc`, `*.gpg`, `*.sqlite`,
  `*.db`, `*.sql`, `*.ovpn`, `wp-config.php` and a few more.
- What git ignores stays out of every folder they pack, with or without a `package.json`: by the folder's own
  `.gitignore` files, by those above it up to the repository's top, by `.git/info/exclude` and by your own ignore
  file. Outside a git repository only the `.gitignore` files inside the folder count. Where a rule above names the
  folder you pack or its contents (`dist`, `dist/*`), it is a build's output: the rules above it don't count inside
  it, and a line names what they would have left out and that went in, for a build's own pack too. Where a rule above ignores a folder it is in, or everything
  (`*`), only that rule doesn't count, and a line names it. A `.gitignore` of nothing but `*` in the folder itself,
  as a build writes one, doesn't count either. An `index.html` that a rule leaves out stops the pack, with the rule's
  file and line.
- They say what they left out: by name, up to five and then how many more.
  The command stops when a page's script or stylesheet tag loads a file that was left out, since that page would
  break; for a picture or any other file a tag loads it says so and packs.
- Packing a folder stops when the manifest's `alto.actors` or `alto.server` names a `main` that isn't in it. The
  deploy refused it before.
- `alto publish` says where to add a missing `version`, also when Vite or Next.js wrote the manifest.
