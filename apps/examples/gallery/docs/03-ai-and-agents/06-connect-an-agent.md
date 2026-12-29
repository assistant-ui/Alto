# Connect an agent to one file

Use an assistant you already have to read a note or change a board in Alto. Give it access to one Alto cloud file. Your assistant needs to support remote **MCP** servers and OAuth. MCP is the Model Context Protocol, a way to discover and call an app’s tools.

**The assistant acts as you in that file.** If you can edit, it may have tools to write or delete information. Asking it to read only still leaves those tools available. Start with a copy and sample data.

Your assistant can run elsewhere. Its own plan and usage charges apply. [Alto’s AI settings and limits](03-ai-and-voice.md#control-spending) can’t cap that bill. You don’t need to connect a Mac to Alto.

## Try it with a note

1. [Upload a small Markdown file](../02-apps-and-files/05-upload.md) with a few lines of sample text. Use something you’re happy to send to your AI provider.
2. In **Library**, open the file’s menu and choose **Copy file address**. Use this address, without a sharing key. A link for joining a file or a tab address starting with `/apps/` won’t work here.
3. In the assistant’s settings, add a remote HTTP MCP server. Paste the file address and append `/mcp`. For example, if the address ends in `/sam/trip.md`, the server address ends in `/sam/trip.md/mcp`.
4. Follow the sign-in prompt. Check your account, the file, the agent and where Alto will send you back. Choose **Allow** only for a request you started.
5. Ask *Use the Markdown read tool and tell me how many lines are in this note. Leave the note unchanged.* Compare its answer with your file.

## Find the available tools

Open **App info** on Home and look for **Tools**. Each app supplies its own. Markdown can read and replace text. Stickies can list, add, move and remove notes. If an app offers no tools, a server address alone won’t add them.

In **Pages**, an agent can read, edit, comment and resolve threads within its access. If you [wrote a skill](../02-projects/02-pages-comments.md#write-a-skill-for-an-agent), check the current instructions and ask the agent to use that skill for a specific task.

If the client can’t connect, check the file in your browser, copy its current address again after a move or rename, and make sure the client supports signing in to a remote server. For command-line access, see [Use the Alto CLI](../06-developer-tools/01-cli.md).

## Revoke access

In Alto, open the file’s **Share** sheet. Under **Connected agents**, find the agent and choose **Revoke**. The owner can revoke anyone’s agent. Other members see only their own agents here.

Revoking a connection leaves the person on the file. They can authorize another connection. To stop both the person and their agents, [remove the person](../02-apps-and-files/03-sharing.md#stop-sharing).

To review your connections across files, open **Manage accounts**, choose your account and look under **Agents in your files**.

Disconnect the server in the client as well. Reopen **Share** to check the connection is gone. Earlier edits stay in the file. Revoking access can’t erase data the assistant already copied.

A [coding session](05-agents.md#let-it-use-an-alto-file) can have several files and connections. If you connected via a session’s **MCP URL**, open **Settings → Agents → Open Agents**, then that session. Choose **Disconnect** beside the client or [end the session](05-agents.md#stop-work).
