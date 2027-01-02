# CLI reference

The `alto` command runs on your computer. Check the installed version and use `--help` to see which options it supports. See [Install the CLI](#/cli/install) for Node.js requirements and the install command.

```sh
alto --version
alto --help
```

Use `alto dev --help` for the [app and release commands](02-release-commands.md). Use `alto inbox help` for [Inbox commands and agent setup](03-agent-commands.md). The commands a file adds depend on its app.

## Sign in

| Command | Effect |
| --- | --- |
| `alto login https://alto-os.com` | Start a sign-in for cloud files. Use a file’s URL for a different host. |
| `alto whoami [url]` | Check which account you’re using. Without a URL it covers saved app sign-ins. |
| `alto logout [url]` | End every sign-in kept on this computer for the URL’s host, including those for host actions and agent sessions, and disconnect this computer’s agent from your agent sessions there. On a [personal host](#personal-hosts), the URL of one app’s file ends only that app’s sign-in. Without a URL this covers every host. |
| `alto hosts` | List separate [personal host sign-ins](#personal-hosts) for managing apps and files. |

Check the host, account and requested access before approving. A CLI sign-in can cover multiple files. For a client that only needs one document, consider the [file’s own MCP endpoint](#/connect-an-agent).

## Attach a file

`alto attach <url> [--as <name>]` reads the app’s available tools and gives that file a local command. Use **Copy file address** on a file in Library. An inbox has [its own commands](03-agent-commands.md#attach-an-inbox).

**The first attach in a terminal asks about agent setup.** Choose whether to install the Claude Code plugin. The CLI remembers your answer. In a script it only attaches the file. Run `alto setup` to install it later. See [agent setup](03-agent-commands.md#choose-an-agent).

```sh
alto files --json
alto inbox boards --json
```

These list the files and inboxes attached on this machine. A new name starts with a lowercase letter, is at most 32 characters long and can include lowercase letters, digits and hyphens. If an app’s name is in use, add `--as` with a different name.

After attaching [a Markdown file as `trip`](#/cli/read-a-file-from-the-terminal), try the following.

```sh
alto trip --help
alto trip read --help
alto trip read --json
```

- `alto <name> <tool> --help` describes that file’s arguments. A dot in a tool name can separate command words. For example, `step.done` becomes `step done`.
- Pass the named arguments or positional values shown in the help. For a text argument use `--<arg>-file <path>` or `--<arg>-file -` to read standard input.
- `--json` gives a program the result without the terminal formatting. Check the process exit status too.
- `alto detach trip` removes the local command. It leaves the file in Alto. To revoke a separate client’s access, use [Share](#/connect-an-agent/revoke-access).

`alto headers <name>` and `alto headers inbox --board <PREFIX>` are for a program that needs authorization headers. Their output contains credentials. Keep it out of logs, screenshots, terminal transcripts and chat.

## Manage cloud files

`alto drive` works on files **you own**. Unlike `alto files` it includes files you haven’t attached. All drive commands accept `--host <origin>`. The default comes from `ALTO_SITE`.

| Command | Effect |
| --- | --- |
| `alto drive ls [--all] [--json]` | List folders and files, with paths and IDs. Include Trash with `--all`. |
| `alto drive rename <file> <new-name>` | Change the name in its folder. The name must be available. |
| `alto drive rm <file>` | Move the file to Trash. Collaborators can lose access. |
| `alto drive restore <file>` | Restore one of your files from Trash before permanent deletion. |

Use an ID, path or unambiguous name. In a script, prefer the ID. Quote names with spaces. Check `alto drive ls --all` if something’s missing. Alto cloud keeps trashed files for 30 days. [Restoring and deleting files](#/copies-and-trash).

## Personal hosts

These commands are for a compatible host where you have permission to manage apps and create files. Support depends on the host. An ordinary app sign-in doesn’t authorize host management.

| Command | Effect |
| --- | --- |
| `alto host login <host>` | Show an approval link and code and wait for approval on that host |
| `alto host apps <host> [--json]` | List the apps with builds on the host |
| `alto host new <host> <app> [--class <Class>] [--json]` | Create a file and print its link. Name the app by its DID or name, or supply a signed bundle to send first. |
| `alto host push <host> <bundle> [--json]` | Send a newer build without creating a file. Existing files on this host can pick it up when opened. |
| `alto host logout <host>` | End this machine’s host sign-in and forget it locally |

For a bundle, supply a signed `.wbn` file, a bundle URL or an install link. Confirm the destination and test the build before sending it. [`alto push`](02-release-commands.md#push) targets a development dashboard.

## Configuration and updates

| Variable | When to set it |
| --- | --- |
| `ALTO_SITE` | Site for Drive, sessions and CLI updates. Defaults to `https://alto-os.com`. If your only sign-in is on Alto’s old domain, commands that need it keep using that sign-in. |
| `ALTO_URL` | Choose the Alto dashboard for `dev` and `push`. A command’s `--url` wins. |
| `ALTO_CONFIG_DIR` | Choose another CLI configuration folder. Defaults to `~/.config/alto`. |
| `ALTO_AUTO_UPDATE=0` | Disable automatic CLI updates. Otherwise the CLI checks at most once an hour. |
| `ALTO_NO_BROWSER=1` | Use manual browser handoff for [Git sign-in](02-release-commands.md#git). |

Keep your config folder private. On first use, an existing AppOS or Inbox CLI configuration can carry over. Selecting a different config directory doesn’t isolate changes to Git or agent settings.

`alto update` explicitly checks the selected site and installs a newer signed CLI when available. From inside an Alto source checkout the development commands can run the checkout’s own code. Check the help from your app directory if it differs.

### Remove the command

For `npm install -g @alto-os/cli`, run `npm rm -g @alto-os/cli` to remove the global launcher. For `npx @alto-os/cli` alone, there’s no global launcher to remove.

Both commands download the CLI on first use, even with `--help` or `ALTO_AUTO_UPDATE=0`. They share one copy in `~/.local/share/alto-cli`, or `$XDG_DATA_HOME/alto-cli` if you set that variable. Once you’ve finished using it, you can delete that folder to remove the downloaded releases.

A direct installation of `https://alto-os.com/alto-cli.tgz` uses a different package name. If you installed that URL with npm, remove it with `npm rm -g alto-cli`.

Removing the command leaves your configuration, sign-ins and any tools you added to your editor or agent in place. To [sign out](#sign-in), do that before uninstalling.
