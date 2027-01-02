# Build with agents

A coding agent can make an Alto app in a folder on your computer. Start small enough that you can tell whether it works in one try. You don’t need to connect the agent to your Alto account.

If you’d like to stay inside Alto, [ask Chat to make an app](../03-ai-and-agents/04-make-an-app.md). To give a running agent access to an existing document, [connect it to that file](../03-ai-and-agents/06-connect-an-agent.md).

## Start a project

Use a new, empty folder. Open it in your coding agent, or choose it when [starting a session on your Mac](../03-ai-and-agents/05-agents.md) if available. Coding agents can run commands on your computer. Check what your agent can reach before you start.

Try this message. Replace the game and test with your own idea once you have a working example.

```text
Build a small Alto app called Scorekeeper in this folder.
Read https://alto-os.com/explore/docs/local-development.md first.
Use Vite and @alto-os/sdk/vite. Make npm run build produce dist/app.wbn.

Show two players, Ada and Jo. Start both at zero.
Give each a +1 button. Undo removes the last point from either player.
Keep scores only until the page reloads. Use no outside services.
Make it usable on a phone, in dark mode and with the keyboard.

Try Ada, Ada, Jo, Undo. I expect 2 and 0.
Run the build. Show me how to test it and what files changed.
Leave installation, signing and publishing to me.
```

If the agent can’t open links, give it the [local development guide](../06-developer-tools/02-local-development.md) as text. [The documentation index for agents](https://alto-os.com/llms.txt) lists the rest. An agent that takes MCP servers can search the docs itself. Add `https://alto-os.com/mcp` to it. It needs no sign-in.

## Try what it built

1. Check the project files, including scripts and dependencies in `package.json`. A scorekeeper needs neither passwords nor access to your files.
2. With the [Alto CLI](../06-developer-tools/01-cli.md#install) installed, run `alto dev .` in that folder. Keep the terminal open. Open the private preview link it prints.
3. Give Ada two points, then Jo one. Press **Undo**. Check both scores. Try Undo at zero and use the Tab and Enter keys to play a round.
4. Describe one failure or change at a time. Ask the agent to check the same steps again after it edits the code.

> At 0–0 I can still press Undo, and the page goes blank. Disable Undo when the history is empty. Test it after I remove the last point too.

## Add a file when you need one

To keep games after a reload, tell the agent what one file should hold. Ask for a plan before changing how data is stored.

```text
One file is one match. Store the players and scoring history in the file.
Read https://alto-os.com/explore/docs/live-files.md.
Explain how a new game, reopening a saved match and a viewer will work.
Keep the two-player screen usable when the host is unavailable.
What would you test before inviting a second player?
```

For live scores, point it to [Statewire](../07-app-development/04-statewire.md). For a commentator agent that can check the score, give it a [read-only tool](../07-app-development/07-mcp.md#add-a-read-and-a-write).

## Keep a version you like

Stop the preview with Ctrl+C. Keep your source in version control or save a separate copy. Before you [sign a build](../06-developer-tools/03-distribute.md), review the changes and test the app with an empty profile. Keep your signing key outside the project and out of agent conversations.
