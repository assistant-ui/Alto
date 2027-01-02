# Use the Alto CLI

The `alto` command runs apps in development, signs releases and connects a terminal to Alto files. If you only want to pack a website for embedding, the smaller [`alto-sdk pack` command](../03-embed-an-app.md#3-pack-it) comes with the SDK.

## Install

Use Node.js 22.18 or newer and npm on macOS or Linux. The npm package adds the `alto` command. The first time you run it, it downloads and verifies the CLI from alto-os.com.

```sh
node --version
npm install -g @alto-os/cli
alto --version
alto --help
```

Use the full name, `@alto-os/cli`. The package named `alto-cli` on the npm registry is unrelated. If the terminal can’t find `alto`, check that your Node installation’s global bin directory is on `PATH`.

To see the help without adding a global command, use `npx @alto-os/cli --help`. Both methods keep the downloaded release in `~/.local/share/alto-cli` or `$XDG_DATA_HOME/alto-cli`. [Remove the CLI](#/cli-reference/remove-the-command).

If npm says `EEXIST`, you already have an `alto` command. Run `alto help`. If it starts with “alto: the Alto CLI”, you have Alto’s CLI. If you installed the unrelated `alto-cli` from the npm registry and no longer need it, run `npm rm -g alto-cli` before installing Alto.

You can also install the CLI directly from Alto’s release URL into npm’s global folder.

```sh
npm install -g --allow-remote=all 'https://alto-os.com/alto-cli.tgz'
```

The CLI can get a new build under the same version number. Run `alto update` to check your build and install a newer release. [How updates work](#/cli-reference/configuration-and-updates).

For app development, go straight to [Run your app locally](02-local-development.md). The rest of this page is for working with files you keep in Alto.

## Read a file from the terminal

Use a sample Markdown document in your account. In **Library**, choose **Copy file address** from its menu. Use it in the command below, without `/mcp` or a sharing key.

The first successful attach asks whether to install Alto’s Claude Code plugin on your machine. **For CLI use alone**, choose **No**. You can install it later with `alto setup`.

Replace the example address with your own.

```sh
alto attach 'https://alto-os.com/sam/trip.md' --as trip
alto files
alto trip --help
alto trip read --json
```

1. Follow the sign-in instructions in your terminal. Check the account, host and access requested before approving. A CLI sign-in can cover more than one file. For a client that should act in just one, use [the file’s MCP server](../03-ai-and-agents/06-connect-an-agent.md).
2. `trip` is a local command name. `alto files` lists attached files. `alto trip --help` shows this app’s tools, which vary by app.
3. Markdown’s `read` returns the text and a revision. Try `alto trip write --help` before considering an edit. A write replaces the document and requires the revision you read.

To drop this local name, run `alto detach trip`. To sign out of the cloud from the CLI, use `alto logout https://alto-os.com`. Check other work using that sign-in first.

## Use several files with an agent

An **agent session** has its own MCP address. You decide which files to open there. For example, make a session for reviewing the trip plan and open the file with view access.

```sh
alto login https://alto-os.com
alto session new 'Trip review'
alto session ls
```

Replace `SESSION_ID` with the ID beginning with `as_` and use your own file address.

```sh
alto session open SESSION_ID 'https://alto-os.com/sam/trip.md' --as plan --view
```

Open [Agents](https://alto-os.com/agents) and find the session. Check which files are open and leave **Agents can open files** off to limit it to the ones you choose. A session has one agent. To connect an MCP client, use **MCP URL**. Choosing **Take over** disconnects the previous agent when the new one signs in. If it only reads tools once, use the alternate address labeled for those clients.

If you use the CLI as your agent, connect this machine and subscribe the session to an event. The CLI can’t take over another agent’s session.

```sh
alto session connect SESSION_ID
alto session events
alto session subscribe plan.changed
```

Once you’re finished, close the file or end the session.

```sh
alto session close SESSION_ID plan
alto session end SESSION_ID
```

## More commands

Browse the [CLI reference](#/cli-reference), [build and release flags](#/release-commands) or [agent and Inbox commands](#/agent-commands).

- `alto drive ls` lists your cloud files. `alto drive ls --all` also shows Trash.
- `alto inbox help` covers Inbox’s own commands. `alto inbox boards` lists attached inboxes.
- `alto sign` makes a signed bundle. `alto publish` also writes an update feed. [Choose an identity](03-distribute.md#choose-an-identity) before distributing the first copy.
- `alto update` checks for a newer CLI. Set `ALTO_AUTO_UPDATE=0` to disable automatic checks.

Keep the CLI’s configuration, keys and login files private. Commands such as `alto headers` print credentials for another program. Never paste that output in a support request or agent conversation.
