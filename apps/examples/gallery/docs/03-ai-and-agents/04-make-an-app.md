# Make an app with Chat

Turn a small task into a tool you can use again. Try a counter for a board game. It’s easy to test and needs no personal data.

## Describe the first screen

[Sign in](../01-start-here/02-sign-in.md) and [set up AI](03-ai-and-voice.md) if you haven’t yet. Open **New**, choose **+ → Chat** in the search field and send a request like this.

> Make a two-player scorekeeper. Start Ada and Jo at zero. Give each a big +1 button. Show the higher score in bold. Add Undo for the last point. Keep scores just for this game.

Chat makes an app draft. On a wide screen, it runs next to the conversation. On a phone, tap the app card in the conversation to open it.

## Try it before keeping it

Give Ada two points, then Jo one. Press Undo. Ada should have two points and Jo zero. Try Undo again at the start of a game.

If something is wrong, tell Chat what you did, what happened and what you expected. Keep the change in the same conversation.

> After I undo the first point, Undo still subtracts one. Disable it when there’s nothing left to undo. Leave the scores and layout alone.

To think through the next change first, ask for a plan and say *don’t change it yet*. Then tell Chat to go ahead, in the same conversation. Review any unexpected request for permissions. A scorekeeper like this shouldn’t need your microphone or a GitHub connection.

## Keep a version on Home

Open the draft’s **More** menu and choose **Add to home screen**. Later, choose **Update home screen app** to replace that copy with the edited version. Go to **Home** and open the app there to compare it with the draft.

**The conversation can follow you to another device. The editable draft stays in this browser.** If the app card says **Deleted, or made in another browser**, look in **Library** where you made it.

## Take the scorekeeper with you

- **To keep editing elsewhere**, open the original draft, choose **Show code → Download zip** and [import it on the other computer](../02-apps-and-files/06-send-an-app.md#move-an-editable-draft). That makes a separate draft. Keep the original to update its Home copy.
- **To let a friend play**, choose **Download** on the Home app’s menu. [Send the app file directly](../02-apps-and-files/06-send-an-app.md#send-a-working-copy). They get their own scorekeeper. Your next edit stays with you.
- **To give anyone a copy and future updates**, [publish the Home app](../05-building-apps/02-publish-an-app.md). Check for private information in the code and assets first.

This scorekeeper keeps the score for one game on one screen. Signing in or sending the app won’t make two screens count together. For that you need an app with [a shared file](../02-web-apps-as-files.md).
