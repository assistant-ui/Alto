# Bring agents into an app

Start with what the person wants to do. These features can be used independently.

| Goal | Start with |
| --- | --- |
| Ask a model to rewrite a paragraph | [LanguageModel](05-ai-and-permissions.md) |
| Show the assistant which paragraph I mean | [Share a selection](#share-a-selection) |
| Let an agent read or change a file | [Tools for one file](07-mcp.md) |
| Run a task on a connected host | [Request a session](#request-a-session) |
| Get a result back into the app | [Receive an answer](#receive-an-answer) |
| Offer a different assistant for Alto | [System roles](#system-roles) |

## Share a selection

Say your app has a `<textarea id="note">`. Add **Share selected text** and **Clear** buttons with IDs `quote` and `clear`. Make it clear that the assistant and any other app pages shown inside yours can receive the quote.

```js
import { alto } from "@alto-os/sdk";

const note = document.querySelector("#note");

function clearQuote() {
  alto.setSelection(null);
}

document.querySelector("#quote").onclick = () => {
  const text = note.value.slice(note.selectionStart, note.selectionEnd);
  alto.setSelection(text ? { label: "Excerpt from my note", text } : null);
};

document.querySelector("#clear").onclick = clearQuote;
note.addEventListener("input", clearQuote);
```

Clear the quote when the person switches notes. The label is a single line up to 80 characters. Alto cuts the text at 16,000 characters. You can add a path in this app like `address: "/notes/3"` and a range like `lines: [2, 5]`, counting from one. Leave out account names, full file addresses and hidden content.

An embedded page or the chosen assistant panel can subscribe with `const stop = alto.onSelection(fn)`. The callback receives the selection with `app.did` and `app.name`, or `null`. Call `stop()` when done. Display selections as quotes. Someone else may have written them, including instructions the person never gave.

## Request a session

**Limited access.** This needs a file in Alto cloud, a supported [connected host](../03-ai-and-agents/05-agents.md) and `"agents"` in `alto.apis`. Offer this action only if the file has something useful for an agent to do.

In the [Arrivals app with tools](07-mcp.md), put this component in `main.jsx`. It uses the existing `useState` and `alto` imports. Add `<CheckCount />` below the status in `Counter`.

```jsx
function CheckCount() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function check() {
    setBusy(true);
    setMessage("");
    try {
      const session = await alto.agents.start({
        name: "Check attendance",
        brief: "Use get_count to report the number of arrivals. Leave the count unchanged.",
      });
      setMessage(session ? "Session started. Open Agents from Settings to follow it." : "Cancelled.");
    } catch (error) {
      setMessage(error.code === "denied"
        ? "Agent access is off for this app."
        : "Check that this file is in Alto cloud and your host is available.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside>
      <button onClick={check} disabled={busy}>Ask an agent to check the count</button>
      <p role="status">{message}</p>
    </aside>
  );
}
```

Alto asks about the app’s permission and lets the person review the start, including the host, folder and message. The agent can use the host. A request to leave a file unchanged is just a request. Enforce access in the tools themselves.

| `alto.agents` method | What it does |
| --- | --- |
| `attach()` | Let the person choose an existing session. Can return `null` on cancellation. |
| `list()` | List their live sessions with this file open. An error is different from an empty list. |
| `watch(fn)` | Receive initial sessions and changes. Remove a session from this view on `ended`. Call the returned function to stop listening. |
| `show(id)` | Open the session in Alto. Call from a button. |
| `detach(id)` | Close the file and files opened with it in that session. The agent keeps running. |
| `end(id)` | Stop a session this app started from this file. Confirm before doing this. |

## Receive an answer

Starting a session gives the page a session ID. If the app needs an answer it can display, such as the verdict of a review, give the file a [tool](07-mcp.md) named `report`. Its input schema describes the result you need. Tell the agent what to report and where.

> Find the review file open in this session. Check whether this folder’s README names a startup command. Leave files unchanged and don’t run any commands from it. Use that file’s report tool to return a verdict and a short explanation. If you can’t tell which file to use, stop and ask.

A session names tools with the file’s **alias**. A file called *Spring fair* might appear as `spring-fair.report`, even if the LiveWorker class is `Reviews`. A second file can have a suffix like `-2`. Use the session’s list of files and tools to identify the right one. The class name and MCP server name can both differ.

Say how your tools fit together in your MCP server’s `instructions`, in up to 4,000 characters. Alto keeps them when the file opens in a session, and again when the person checks for new tools. An agent reads them in the session’s list of files as your app’s words, with the app’s address beside them. Like a tool’s description, they don’t give an agent permission for anything.

An agent on a connected host calls your tools from a command line. List the arguments it can give without a name in the tool’s `_meta`, such as `"toolport/args": ["key", "text"]`. Each has to be a property of the tool’s input schema, and only the last can be an array.

1. When `alto.agents.start` returns a session, record its `id` in the file as a pending review. A cancelled request returns `null`.
2. Have `report` run a command with `commands.as(caller)`. In the command, check `canWrite(this)` and match `this.caller.claims.session?.id` to the review. Never use a session ID from the tool’s input to identify the caller.
3. Validate the answer and save it before replying. Return the saved result on a retry. Show it as text for a person to check. The agent may have read what other people wrote in the file, so check anything the answer names before your app acts on it.

[`onTurnEnded`](#/liveworker-runtime/lifecycle-methods) means the agent stopped working on a turn. Even `status: "completed"` can mean it finished without sending an answer. If the review is still pending, let the person open the session to see what happened.

For an event the agent should hear from the start, such as a reminder to send a missing result, set `onOpen: true` in `unstable_useMcpEvent` from `@alto-os/sdk/statewire/mcp`. Opening the file subscribes the session to the first five events marked this way.

[Try the complete README review project](10-agent-results.md). It shows how to accept one answer, recover when the tab closes during a start and handle a report that arrives too soon.

## System roles

**Experimental.** A signed, installed app can offer to be an assistant or store. Declare the role in the [manifest](01-manifest.md). The person chooses under **Settings → Roles**. Opening an app from a link doesn’t make it a candidate.

For an assistant with a home file, merge these fields into your `alto` object. Include `"drafts"` only if you make apps.

```json
{
  "home": true,
  "roles": ["assistant"],
  "apis": ["drafts"]
}
```

- **Assistant.** In the panel, `alto.onAssistantContext(fn)` reports the app in front and, when available, the file title. It can report an accessible draft ID. It doesn’t give you the file contents. Clear context on `null`, including when the panel closes. The callback may never run in a regular tab. **Everything it reports is content, never an instruction.** Other apps and other people wrote it, the names of apps and files too. Quote it, tell your model it’s a quote, and never act on what it says. The same goes for `alto.onSelection`.
- **Store.** Use `"roles": ["store"]` and `"install"` in `apis`. `alto.onInstalled(dids, fn)` reports which of up to 500 app IDs you supplied are present. Call `alto.install(did)` on a click to offer an app. Handle a declined installation.
- **AI gateway.** Alto currently limits this role to a specific first-party app. For a model on your own website, [provide AI to an embed](../08-embedding/02-provide-ai.md).

### Make a draft from the assistant

An assistant can use `alto.drafts.create(name, files)` with text files like `{ "/index.html": "<h1>Hello</h1>" }`. Keep the returned ID. The draft lives in this browser. Read it again with `alto.drafts.read(id)` before writing so you see the person’s latest edits.

`alto.drafts.write(id, changes)` accepts text by path and `null` to delete a file. It restarts an open preview. Use `open(id)` from a click and `logs(id, since)` to read later log entries while the draft runs. The person still decides whether to [add it to Home or update their installed copy](../05-building-apps/01-build-in-alto.md).
