# Run a coding agent on your Mac

**Limited access.** Open [Agents](https://alto-os.com/agents), or **Settings → Agents → Open Agents**, to see whether you can connect a **host**, the Mac or server your agents run on. If Alto says connecting isn’t open yet, you can still [make an app with Chat](04-make-an-app.md) or [build it yourself](../05-building-apps/01-build-in-alto.md).

A coding agent can run commands, edit a project and work with Alto files you open for it. **It runs as you on your Mac.** The folder you choose is where it starts. It can reach other files and use programs available to your Mac account. Your agent provider’s plan and usage charges apply. Alto’s daily AI limits don’t cover this work.

## Start a small task

1. Open [Alto for Mac](../01-start-here/04-devices.md#get-the-mac-app), sign in, then open **Settings → Agents → Open Agents**, and there **This Mac**. Choose **Use this Mac**. Check the account email before you agree.
2. Follow the setup steps for an agent such as Claude Code. You may need to install it and sign in separately, even if you already use it in Terminal.
3. Choose a **new folder** for your first task. Only add project folders you trust under **Folders**. Projects can contain instructions and scripts that run automatically.
4. In **What should the agent do?**, try *Create a single index.html with a packing list and three checkboxes. Use only HTML. Tell me how to open it.* Check the folder, agent and message, then choose **Start**.

Starting here is your approval. Check **Sessions** for progress. In a browser signed in to the same account, open **Settings → Agents → Open Agents**, choose the host, then the session to read its **Transcript** or send another message.

## Let it use an Alto file

On a supported cloud file, open the file tab’s menu and choose **Add agent**. Choose the session you started or **New session on** your host. Check that you’re comfortable giving the agent access to this file, including other people’s contributions.

In the session, **Open files** shows what’s available. Leave **Agents can open files** off if you want to choose each file yourself. With it on, an agent can open other files you can access. The **Log** lists calls through this session and can contain private text. A call that has no answer after ten minutes, or that a restart cut off, is listed as one that may have gone through.

Choose **Remove agent** in the file tab’s menu to close that file for the session. This leaves the agent running. For an agent you already run outside Alto, see [Connect an agent to one file](06-connect-an-agent.md).

## Choose which tools an agent can use

In **Files and connections**, choose **+ File** or **+ Connection**. Pick the tool access before you choose **Open**. To change it later, use the arrow beside the file or connection.

- **All tools** allows every tool the file or connection offers, including new ones.
- **Read-only tools** allows only tools the app or server marks as read-only. Alto checks the mark again while an agent uses them. If a tool loses it, the agent can’t call that tool until you choose **Read tools again** and the mark is back.
- **Selected tools** starts with every tool off. After opening, check each tool you want to allow. Uncheck it to take that access away.

For example, to let an agent review a Pages file, choose **Selected tools**, open the file and check only `read` and `comment`. The agent can leave a comment, but it can’t use `edit` or `resolve_comment` through this session.

**Read tools again** updates the list. In **Selected tools**, new names stay off even if you checked every previous tool. If a checked tool disappears, it stays selected for when it returns. Uncheck it while it’s marked **Unavailable** to revoke it.

Switching modes replaces your previous choices. Your file role still applies: a file you may only view gives the agent only its read-only tools. These settings cover calls through the session’s MCP URLs. They don’t change which events the agent receives, which the file’s row lists under **Agent hears**, or what it can do outside the session.

If a connection signs you out, choose **Sign in again** and use the same account. The connection stays open in the session. If you retry while the first window is still open, you can finish in either window.

## Start from a phone or browser

To reach your Mac while you’re away, leave Alto open and keep the Mac awake and connected. Before you go, open **Settings → Agents → Open Agents** on your phone and check that the Mac says **Online**.

The Mac may ask you to approve a new session. Check the whole first message and the folder there. If you see a code, check it against the **Agents** page on the device you’re using.

To approve starts on your own phone or browser instead, open **Settings → Agents → Open Agents** there and choose the host. Choose **Set up this browser** if offered. On your Mac, open **Settings → Agents → Open Agents**, then **This Mac → Devices**. Enter the code shown on the other device’s **Agents** page, name the device and choose **Add**.

- Only use a code you got there yourself. Never add a code sent in a message or shown by another app.
- Keep **Confirm each start** on. Use Face ID, Touch ID or your device password when prompted.
- If your device can’t confirm starts, choose **Writing Only**. You can message a running agent from that device, but a new start from it needs approval on the Mac. With **Starts Too**, anyone using that device could start an agent without confirming.
- A paired device can write to running agents without another confirmation. If you [lose it](../01-start-here/04-devices.md#if-you-lose-a-device), choose **Remove** under **Devices** on the Mac and check the running sessions.

## Stop work

Open the session in Alto and choose **More → End session…**. Check that it stopped on the Mac, especially if the host was offline. Quitting Alto can leave agents running in the background. Removing a host from the web list can also leave them running.

To stop using the Mac for agents altogether, choose **Stop using it…** under **This Mac** in the Mac app and read the confirmation. Ending a session doesn’t undo changes the agent made. Alto cloud keeps ended sessions in **Trash** for 30 days.
