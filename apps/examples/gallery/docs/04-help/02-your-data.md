# Your data and privacy

Use apps you trust with the files you open in them. A file in your account can be private to other Alto users and still be readable by the app you use and by the service hosting it.

## Who can read a file?

- **The app.** It gets the contents of files you use with it and your role. It can send data to other services. Open **App info** to check its publisher and the websites its backend may contact. Alto doesn’t review every app.
- **The host.** Alto cloud files aren’t end-to-end encrypted. Under the [privacy policy](https://alto-os.com/privacy), Alto staff may look at content only if you ask, if they need to fix or protect Alto, or if the law requires it. If an administrator changes who has access, Alto records the change and notifies the owner. Other hosts have their own policies.
- **People you share with.** They can see the file’s contents, folder names in its address and your name, handle and picture. They can keep copies. Check **Share → People** and **Link access** separately. [Stop sharing a file](../02-apps-and-files/03-sharing.md#stop-sharing).
- **Agents you connect.** The file owner can see the agents you connected. Logs can contain prompts, tool output and file contents. To stop an outside assistant, open **Share → Connected agents** and [revoke access](../03-ai-and-agents/06-connect-an-agent.md#revoke-access). Check any [coding sessions](../03-ai-and-agents/05-agents.md#stop-work) separately.

An app can learn your name, picture and handle when you add it or interact with a file. Alto doesn’t hand your account email or provider keys to an app just because you open it. Information you type into the app goes to that app.

## Check what leaves Alto

**Chat** keeps conversations and attachments in your account. The provider that answers gets what the app sends, including any attachments. [Check which provider gets a request](../03-ai-and-agents/03-ai-and-voice.md#use-another-provider) if you use AI Gateway. Voice input can send audio to your browser’s speech service or to ElevenLabs. [Check who bills you](../03-ai-and-agents/01-ask-alto.md#which-assistant-am-i-using) and [where you saved your key](../03-ai-and-agents/03-ai-and-voice.md#remove-a-key).

**[Chat in an open file](../03-ai-and-agents/01-ask-alto.md#work-in-the-open-file)** reads and changes it once you allow it. What it reads goes to your AI provider and stays in the conversation in your account until you delete it. In Pages that can be the whole page, including code files, comments and resolved threads. Selecting a sentence doesn’t limit that access. Sharing the file doesn’t share the conversation. Even a viewer can ask about a file. Everyone with access to it sees edits the assistant makes.

**Connections** let apps use services such as GitHub with your permission. To cut off access, [review app permissions and connections](../03-ai-and-agents/02-app-permissions.md). If you pasted a private key into a chat, app or public build, revoke the key with its provider.

**Published apps** are public, including code inside the bundle. Taking an app down leaves existing copies in people’s hands.

## Leave a shared computer

**Before you start, use a separate browser profile.** Other people who use the same profile can see work you keep on this device.

Pages, Design, Registry and Baseline have [assistants of their own](../03-ai-and-agents/01-ask-alto.md#which-assistant-am-i-using). Their chats and unsent drafts stay in this browser for each file. They don’t appear in Chat or on your other devices. Copy out what you want to keep: Safari clears them each time you quit it, and any browser does after 30 days without a new message.

Images used to have one too. Chats from then stay in this browser in the same way, for each picture. Open the picture and choose **Download earlier chats** at the top to keep them as a text file.

Signing out clears the chats and drafts these apps kept here while you were signed in, even if you closed the apps earlier. It also clears what they kept under another host’s sign-in. Leave Alto open for a moment after you sign out so it can finish. If you close it right away, or an app can’t be reached, Alto clears the rest the next time it opens in this browser. Someone who signs in with a different account won’t see them. Conversations in Chat stay in your account.

If your sign-in ends without you signing out, because it ran out or you ended the session from another device, nothing is cleared at that moment. The clean-up happens when an Alto page next opens in that browser. Copies of files go at once. What you wrote and didn’t send stays for a day, so it’s still there if you sign in again in that browser, and is removed after that. It goes sooner if someone else signs out in that browser or opens the same app there.

A draft made without an account in Canvas or [Stickies](../02-projects/00-stickies.md) stays open to anyone using the same browser until it’s deleted. The next person who signs in can add it to their account. If you have older notes in Stickies and chose **Keep them here**, the notes stay in this browser until someone agrees to move them. Anyone using the same profile can make that choice.

A private cloud file still needs your account to open it. When you sign out, its name leaves the tabs, the sidebar, search and Home. This browser keeps it for when you sign in again.

1. [Move your boards](../01-start-here/02-sign-in.md#bring-a-board-with-you) and check your latest changes in **Library → Alto cloud** or on another device. For anything still under **This device**, use the app’s own download option if it has one, or copy out the content you need.
2. If you made an app, open it in **Library**. Choose **Show code → Download zip**. [Try the ZIP on your own computer](../02-apps-and-files/06-send-an-app.md#move-an-editable-draft). It gives you the code. To go on updating the app you already gave out, [save its release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer) too.
3. In **Settings → AI & voice**, choose **Remove from this device** beside your ElevenLabs key or your local Anthropic key. Both can remain after sign-out. Leave other people’s keys alone. **Keep your account key** if you use it on your own devices. [Check the labels](../03-ai-and-agents/03-ai-and-voice.md#remove-a-key).
4. In the account menu, choose **Sign out**. This ends your Alto and assistant-ui session in this browser. Your other devices stay signed in. If you added other hosts, sign out of each in **Manage accounts** first.
5. Close your windows and remove private downloads. Local files, app drafts and settings can remain in that browser. If you used a separate browser profile just for yourself, remove it once you have your copies.

**You don’t need to clear site data to sign out.** Doing so in a shared profile can erase other people’s local work too. [Lending someone your phone?](../01-start-here/04-devices.md#before-you-lend-someone-your-phone) Check what’s still on it first.

On a computer you no longer have, [check access from another device](../01-start-here/04-devices.md#if-you-lose-a-device).

## Request your account data

Alto handles data requests by email. Write to [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com) from your account email and ask for a copy of your information. You can do this without signing in or closing your account. There’s no way to import that copy back into Alto.

To keep working on another device, [sign in to the same account](../01-start-here/04-devices.md). To keep a record of a particular file, [export its data from Library](../02-apps-and-files/04-copies-and-trash.md#export-data-zip).

## Close your account

Alto deletes your account **30 days after you ask**. You can change your mind until then. When the account goes, **the files you own are deleted, except shared ones that pass to someone on them**. People keep what you wrote in their files and any copies they saved separately, such as downloaded PDFs.

Before you ask for closure, check three things.

- **Shared work.** Under **Close account** you see the shared files you own, and what becomes of each. Choose **Hand over** to pick who gets one; [they have to accept](../02-apps-and-files/03-sharing.md#hand-a-file-over). Otherwise it goes to an editor who can take it: people you added first, then people who joined by a link, whoever has been on it longest. Choose **Delete instead** for a file nobody should keep. An editor who declined the file is left out. A file no editor can take, in Trash, or one that can’t be handed over is deleted.
- **Your records.** [Check what you can keep outside Alto](../02-apps-and-files/04-copies-and-trash.md#keep-a-copy-outside-alto) and save your local app drafts. An export is an archive. Uploading it won’t restore a shared file.
- **Published apps.** [Take down any public page](../05-building-apps/02-publish-an-app.md#take-the-page-down) you want removed. You can do this from Mint even if you lost the draft. People keep their copies. Alto keeps published builds so their files can still run.

Open **Manage accounts** and choose your account. Beside **Close account**, choose **Show steps → Write to privacy@assistant-ui.com**. Send the request from your account email. Say if you want to **keep your assistant-ui sign-in** for other products. The team handles requests by hand.

**Can’t sign in?** Write directly to [privacy@assistant-ui.com](mailto:privacy@assistant-ui.com). See the [privacy policy](https://alto-os.com/privacy) for what Alto keeps and for how long.
