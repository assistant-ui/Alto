# Review a plan in Pages

Use a shared page when you want everyone to edit one plan and keep questions alongside the words they’re about.

## Write a checklist

1. [Sign in](../01-start-here/02-sign-in.md) and open **Pages** from [Explore](https://alto-os.com/explore). Start a new file if you already have a page open.
2. Give the page the title *Saturday walk*. In the page body, type *Meet at the station at ten.*
3. On a new line, type `/` and choose **To-do list**. Type *Pack the blue mug*. You can tick it off right on the page. Use the same menu for a heading, table or callout.

[Save the file](../02-apps-and-files/02-files-and-drafts.md) if asked. Choose **Share** and invite your coauthor as **Editor**. A viewer can read the page and its comments. Replying and writing comments need edit access.

## Ask about a particular line

Select *Meet at the station at ten.* Choose **Comment** in the toolbar that appears. Type *Which entrance?* and choose **Send**.

Choose **Comments** at the top of the page to see the threads. Open one to jump to the passage, type a reply and send it. Comments are visible to people who can read this page.

![A question next to the meeting time, a reply and the Comments panel on the right.](../screens/review.png)

Once you’ve agreed on an entrance, update the sentence. Choose **Resolve** in the thread. To reopen it, expand the resolved threads in **Comments**, open the one you want and choose **Open again**.

## Ask Alto to edit the page

When [Chat can work in the open file](../03-ai-and-agents/01-ask-alto.md#work-in-the-open-file), choose **Ask Alto**, the eyes at the bottom right of the page, or press **⌘.** on Mac or **Ctrl+.** elsewhere. On a phone, choose the face beside **+** in Alto’s top bar. If you own the page or can edit it, try *Change the title to Saturday walk in the rain.*

The first time, Alto asks whether Chat may work in this file. Choose **This file** to allow it, or **Not now** to leave the page alone. After that it can make changes straight away, and coauthors see them. Alto asks again before it takes away much of what is written. Viewers can ask questions but can’t make edits.

Select some words to show what you mean by *this*. A question changes nothing.

Choose **Undo** under a marked change to take back the last answer's edits. If several answers are marked, the button says **Undo last** and earlier edits stay marked. **Accept** keeps all marked edits.

**Before you send**, check the comments too. Even if you select just one line, your [AI provider](../03-ai-and-agents/03-ai-and-voice.md) can receive the whole page, including code files and other people’s comments and replies. Resolving a thread leaves it available to the assistant.

Your provider bills you. A conversation with Chat stays in your account, with what Chat read, until you [delete it](../03-ai-and-agents/01-ask-alto.md#stop-a-reply-or-delete-a-conversation). Sharing a page doesn’t include the conversation.

**Ask Pages** opens Pages’ own assistant when Chat isn’t ready to work in this file. Its chats for this page stay [in this browser](../04-help/02-your-data.md#leave-a-shared-computer). To stop its AI calls, open [Settings → App permissions](../03-ai-and-agents/02-app-permissions.md#change-your-answer), find **Pages** and choose **Turn off** beside **AI**. Chat has its own permission.

When Chat is ready, look for **Download earlier chats** at the top of the page. It appears if this browser still has chats or unsent text from **Ask Pages**. Choose it to save them as a text file.

## Save a copy of the writing

Open the page title at the top left and choose **Download → Markdown**. On a blank page, choose **Import** and pick your `.md` file. You can edit the text again. Comments and replies stay with the original. The owner can [keep a separate record of the comments](../02-apps-and-files/04-copies-and-trash.md#keep-a-copy-outside-alto).

## Work at the same time

To take back an edit, choose [**Undo**](../02-apps-and-files/04-copies-and-trash.md#undo-an-edit) in the menu under the page’s name while the page is still open.

Pages combines edits to different parts of a paragraph. **If you change the same words**, you may see two versions, one below the other. Suppose you change *nine* to *ten* on the train while a friend changes it to *eleven*. When you [reconnect](../01-start-here/04-devices.md#if-you-go-offline), check the meeting time together and keep the right line.

Type `@` to refer to a person, page or date. A mention by itself won’t notify someone or give them access. [Send an invitation](../02-apps-and-files/03-sharing.md) first. For an ongoing discussion, [make a space in Community](05-community.md).

## Write a skill for an agent

A skill is a set of instructions you can reuse. Suppose you want a short reminder for the group before every walk.

1. Start a blank page and choose **Templates → Make an Alto app**, which is a skill. Change its title to *Walk brief*. The skill name under the title becomes `walk-brief`.
2. Under the name, replace the description with when to use yours. Try *Use this to turn walk notes into a reminder.*
3. Replace the sample instructions with your own. For example, *Write three lines for the group. Include where and when to meet, what to bring and what to do if it rains. Ask about missing details before writing.*
4. Review the instructions, especially if others can edit the page. Open the **page title at the top left** and choose **Download → Skill**.

![Walk brief in Pages. The skill name and description sit below the title. Open the title menu at the top left to download the skill.](../screens/skill.png)

Send `SKILL.md` to a teammate who uses an assistant that supports skills. The file contains the name, description and instructions. Your teammate adds it to their assistant and asks it to use *Walk brief* with this week’s notes. Saving the page doesn’t install the skill in Alto Chat or run it.

**The download is a copy.** If someone changes a rule, send a fresh copy. To work from the current page instead, [connect an agent to the file](../03-ai-and-agents/06-connect-an-agent.md) and ask it to read and use the skill.

To [change the plan itself](#ask-alto-to-edit-the-page), open that page and use the eyes at the bottom right.
