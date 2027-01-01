# Ask Alto

On Home, choose Alto’s eyes in the corner to open an assistant beside your work. The default assistant is **Chat**. **Chat** in the sidebar opens it in a tab of its own. Ask it a question, or say what you want and it can [make an app](04-make-an-app.md). You can use Alto without it.

## Start a conversation

1. [Sign in](../01-start-here/02-sign-in.md) and [set up an AI provider](03-ai-and-voice.md). Your provider bills you for calls. Chat saves conversations and attachments in your Alto account.
2. Choose **Ask Alto** on Home or press **⌘.** on Mac or **Ctrl+.** elsewhere. The same shortcut closes the panel.
3. Type *What should I pack for a two-day train trip with a toddler?* Choose **Send** or press **Enter**. **Shift+Enter** adds a line. If Chat asks to use AI, check any daily limit before choosing **Allow**.

![A new conversation in Chat with the plus menu open. It has Attach files and Link a file, app or chat. The model’s name is under the message box, and Dictate and Send are at the box’s right.](../screens/chat.png)

The model name under the message box opens a list of choices. Prices vary by model. Choosing a suggested question or project puts the full request in the message box. Read or change it, then choose **Send**.

## Give it the right context

While the panel is open, the assistant can see the name of the app and file in front of you. An app can also send a selection. Check what’s beside the message before you send it.

| If you want Chat to… | Choose |
| --- | --- |
| Read the packing list in a document | **+ → Attach files**, or paste just the relevant lines |
| Mention a file or app by name | **+ → Link a file, app or chat** or type **@**. Chat gets the name and address. |
| Continue from another conversation | Link the chat. This can include what was said in it. |

Remove unwanted selections or attachments first. Keep keys, private links and other people’s secrets out of messages. [What happens to your data](../04-help/02-your-data.md).

## Say what you want

Chat works out from your words what to do. There is nothing to pick first.

- **A question** gets an answer in words. Nothing is made or changed.
- **A request for an app**, such as *Make a scorekeeper for board games*, [makes one](04-make-an-app.md).
- **A change** to an app is asked for in the conversation the app was made in. Open that conversation from the list and say what to change.
- **Not ready yet?** Say *don’t make it yet* and Chat works through a plan with you first.

## Work in the open file

In [Pages](../02-projects/02-pages-comments.md#ask-alto-to-edit-the-page), Design, Baseline, Registry and Images, Chat can work in the file you have open. You need to be signed in, with Chat as your assistant and work in files enabled for your account. Ask about the file, or say what to write or change there.

The first time, Alto asks you. **This file** allows it in this one, **Always in Pages** in all your files of that app that nobody else can open, and **Not now** leaves the file alone. Alto asks about a shared file by itself. Chat can do there what you can: where you can only view, it only reads. Alto asks again before Chat takes away much of what is written, and before a conversation that read one file goes on to another.

To take a yes back, open **Settings → App permissions**. What Chat already read stays in the conversation until you delete it.

If Chat reads a file but stops without answering, you’ll see “The model ended without an answer.” Choose **Go on** to keep the steps it took and ask it to continue. **Try again** starts the answer over and can repeat earlier changes.

## Stop a reply or delete a conversation

Choose **Stop** to interrupt the current response. Closing the panel hides Chat. To prevent future AI calls from Chat, [turn off its AI permission](02-app-permissions.md#change-your-answer). You keep your conversations and app drafts.

Each conversation in the list has a menu, **More**, and an open one has the same under its title: **Rename**, **Pin**, **Fork**, **Archive** and **Delete**. A fork is a copy to continue another way, about the same app, and has the fork icon at the end of its row. An archived conversation leaves the list until you write in it again: to see the archived ones, point at **Recents** and choose **Filter and sort → Filter by → Archived**.

To delete a conversation, choose **Delete** and read the confirmation. The conversation goes away across devices. A draft you made in it stays in **Library**.

To change which app opens with the keyboard shortcut or the face in Alto’s top bar, use **Settings → Roles → Assistant**. Check what the new assistant can see before switching.

## Which assistant am I using?

In **Pages**, **Design** and **Registry**, the eyes say **Ask Alto** when Chat is ready to [work in the open file](#work-in-the-open-file). Otherwise they open the app’s own assistant, such as **Ask Pages**. If it’s already answering when Chat becomes ready, it finishes first.

Baseline has an assistant of its own beside Chat. There, use **Options → Permissions** to choose when it asks before a change. **Full access** chosen while signed out applies only to that page. It won’t carry over to someone who signs in later.

In **Images** the eyes open Alto’s assistant. Chat looks at the picture when you ask about it, and asks you each time before it has a picture model make or change one. The picture it looked at isn’t kept in the conversation.

Each app’s own assistant keeps its chats for that file in this browser. [Signing out](../04-help/02-your-data.md#leave-a-shared-computer) clears the chats it kept for your account. Conversations with Chat stay in your account.

| Where you started | Who bills you | How to stop it |
| --- | --- | --- |
| Chat in Alto | Your API provider. [Alto’s limits](03-ai-and-voice.md#control-spending) apply only with the built-in service. | In [App permissions](02-app-permissions.md#change-your-answer), turn off AI for Chat. |
| The app’s own assistant in Pages, Design, Registry or Baseline | Your AI provider | In **Settings → App permissions**, find that app and choose **Turn off** beside **AI**. Chat has its own permission. |
| [Your own assistant on one file](06-connect-an-agent.md) | Your assistant’s plan, outside Alto’s limits | In **Share → Connected agents**, [revoke access](06-connect-an-agent.md#revoke-access). |
| [A coding agent on your Mac](05-agents.md) | Your coding agent’s plan, outside Alto’s limits | In the session, use [More → End session…](05-agents.md#stop-work). |
