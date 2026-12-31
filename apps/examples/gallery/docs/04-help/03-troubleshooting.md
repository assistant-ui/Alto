# Troubleshooting

If the latest version of your work is still on screen, **copy it somewhere else before reloading**. Keep the original tab open. Clearing site data or removing an app can erase the only copy.

| What happened? | Start here |
| --- | --- |
| An app crashed or opened to a blank screen | [Check the app](#one-app-won-t-start) |
| A file or app vanished | [Find a file](#my-file-is-missing) or [bring back an app](#an-app-disappeared-from-home) |
| I erased part of a file | [Undo an edit](../02-apps-and-files/04-copies-and-trash.md#undo-an-edit) before closing it |
| Edits aren’t showing up | [Check the save](#i-can-t-save) or [compare files](#someone-can-t-see-my-edits) |
| Storage is full | [Check which limit you reached](../01-start-here/05-accounts.md#see-what-takes-up-space) |
| I can’t get in | [Sign-in help](../01-start-here/02-sign-in.md#when-sign-in-stops) or [check an invitation](#a-link-won-t-open) |
| I shared too much | [Stop sharing](../02-apps-and-files/03-sharing.md#stop-sharing) or [remove an agent](../03-ai-and-agents/06-connect-an-agent.md#revoke-access) |
| I lost a phone or laptop | [Check device access](../01-start-here/04-devices.md#if-you-lose-a-device) |

## My file is missing

If the file is open but you deleted something inside it, [try Undo before closing it](../02-apps-and-files/04-copies-and-trash.md#undo-an-edit). To find a saved file after closing a tab, start on the device you used then.

1. Check **Files** in the sidebar. In **Library**, choose **Search** and enter part of the file or folder name. Open a matching folder to see the files inside. For an unnamed file, look for *Untitled* or [a draft](../02-apps-and-files/02-files-and-drafts.md#find-an-unnamed-draft). If all you remember is drawing a board, open **Canvas**: its page lists the boards.
2. In **Manage accounts**, check the account and host. If you made the file signed out, try the original device, browser and profile. On an iPhone or iPad, [the Home Screen icon and Safari keep separate local files](../01-start-here/04-devices.md#add-alto-to-an-iphone-or-ipad).
3. Check **Library** for someone else’s file. If it’s gone, ask the owner whether you still have access.
4. For a file you own, look in **Trash** and choose [**Put back**](../02-apps-and-files/04-copies-and-trash.md#restore-from-trash). Alto cloud keeps deleted files for 30 days.

If you quit Safari, closed a private window or cleared site data, a file saved only in that browser may be gone. Check for a copy in **Library → Alto cloud** or in your device’s Downloads folder. A board made without an account is deleted 24 hours after it was last open. It can’t be brought back.

If only the Home icon is missing, open the file’s menu in Library and choose **Add to Home**.

## An app disappeared from Home

Find the app in **Library**. Open the app’s menu and choose **Add to Home**. If you only tried the app, find it in **Explore** and choose **Add**.

If you chose **Remove**, adding the app again won’t bring back device-only files it deleted. Check **Library → Alto cloud** for files in your account. [What hiding and removing do](../02-apps-and-files/01-apps.md#hide-or-remove-an-app).

## I can’t save

- If a bar over the file has **Save**, choose it and give the file a name and folder. If the name is taken, pick a different one.
- If the app says you can only view, ask the owner for **Editor** access.
- If Alto can’t reach the file, reconnect and choose **Try again**. A host you run may need to come back online.
- If storage is full, check whether the message names a particular file or the whole account. [Check storage](../01-start-here/05-accounts.md#see-what-takes-up-space).

Check the saved version before closing your original tab. If two versions differ, keep a separate copy of both until you’ve combined your changes.

## Someone can’t see my edits

1. Open **Share → People** on the original file. Check that the other person has joined. A mention in Pages won’t invite them.
2. In **Library**, choose **Copy file address** on that file. Ask them to open that address. Two files with the same name can be separate copies. A download or a file under **This device** won’t show live changes.
3. Check for a **Save** button, an offline message or an error on either screen. [Reconnect and check the saved file](../01-start-here/04-devices.md#if-you-go-offline) before closing either tab.

If you see [two versions of a line in Pages](../02-projects/02-pages-comments.md#work-at-the-same-time), you may have changed the same words at the same time. Check both versions with your coauthor before removing one.

## A link won’t open

**Can’t open this link** can mean a link expired, was turned off or was cut short. Ask for a fresh link in a private message. If the owner gave you access by name, sign in with the invited account and look for **Accept** on Home.

**Switch account** means you’re signed in as someone else. If joining Discord or returning from another app got in the way, [check the sign-in steps](../01-start-here/02-sign-in.md#when-sign-in-stops).

## One app won’t start

**“This window can’t run Alto apps.”** Some in-app browsers block service workers, which Alto needs to open apps. On iPhone or iPad, tap **Open in Safari**. If the button doesn’t work, open [Alto](https://alto-os.com/) in Safari yourself. To try a board there, choose **Continue as guest** if you’re asked and [add Canvas](../01-start-here/01-first-board.md). Files saved only in the original browser stay there.

**“This app ran into an error and didn't show anything.”** Choose **Reload** in the app. If the message returns, note the app name and what you opened. [Made the app yourself?](../06-developer-tools/05-debug-an-app.md#the-screen-is-blank) You may see the line that failed.

Check whether Home and other apps open. If they do, look at **App info** on Home for the app’s publisher and updates. Follow an update prompt or choose **Open again** if offered. If the problem is specific to one file, keep it and try another file in that app to narrow it down.

If Alto itself won’t load, try [Home](https://alto-os.com/) in another tab. A fresh browser profile can help you check whether the service is reachable. It won’t contain your local work.

## A feature stopped working

- **No AI response.** Check the provider key, today’s limit for that app and which app holds the AI gateway role. [AI and voice](../03-ai-and-agents/03-ai-and-voice.md).
- **No permission prompt.** Use **Settings → App permissions → Ask again** for that app and action. Check the browser’s own site settings too. [App permissions](../03-ai-and-agents/02-app-permissions.md).
- **No notifications.** Check the device, the app and the operating system. On iPhone or iPad, open Alto from the [Home Screen](../01-start-here/04-devices.md#choose-where-notifications-appear).
- **Agent offline.** Open Alto on the host, check **Settings → Agents → Open Agents** there and look for a start request. Before trying again, check whether a session already started. [Coding agents](../03-ai-and-agents/05-agents.md).

## Report a problem

Use [Alto’s Discord](https://alto-os.com/discord) for a reproducible bug with sample data, or email [contact@assistant-ui.com](mailto:contact@assistant-ui.com) privately. Include the app, device, browser or Mac app, roughly when it happened and whether you were signed in. A short example helps.

> In Stickies on my phone, I made a yellow note, closed the tab and opened the same board. I expected the note to be there. The board was empty.

Leave out private file addresses, sharing links, sign-in codes, keys and personal data. Crop screenshots to just the problem. Report suspected security issues privately. For a data request, email [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com).
