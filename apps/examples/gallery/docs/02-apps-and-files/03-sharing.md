# Share a file

To share a file privately, invite someone by name from **Alto cloud**. Choose **Viewer** if they only need to read. You’ll each need an [Alto account](../01-start-here/02-sign-in.md), which includes joining Alto’s Discord during the developer preview.

If someone sent **you** a file, [open their link or download](08-open-a-link.md).

**Not signed in?** Sharing takes an account. Choose **Share** and then **Sign in**. A board or document you started on this device moves into your account when you open it again. Then choose **Share** once more.

## Invite someone

1. In **Library**, open the menu of a file you own in **Alto cloud** and choose **Share…**. In apps with a **Share** button, you can start there too. Save the draft first if asked.
2. Enter their **@handle or Alto ID**. They can find both in **Manage accounts**, in their account’s settings.
3. Check the role before choosing **Invite**. **Editor** can make changes. **Viewer** can read. Neither role can invite others by name or change people’s roles.
4. Check **People**. If the invitation is pending, they get access when they choose **Accept** on Home. You can **Withdraw** it before then.

To send someone who already has access straight to the file, choose **Copy file address** in Library’s file menu. That address doesn’t grant a new person access. If you rename the file or move it to another folder, its address changes. People who have access still get there by the old one, as long as no other file of yours has it. Agents and Git need the new address.

## Who can see the folder?

You share [individual files](07-project-folder.md#share-just-the-list). People can see folder names in a file’s address. They can’t browse the folder or open other files through that invitation.

## Open an invitation

[Sign in](../01-start-here/02-sign-in.md) with the account the owner invited. On **Home**, check who invited you and whether you can view or edit. Choose **Accept** to open the file or **Decline** to dismiss the invitation.

If you already have access, look in **Library**. If a file **isn’t shared with you**, check the account on screen. Choose **Switch account** if needed, or give the owner your [handle](../01-start-here/05-accounts.md#give-someone-your-handle) and ask for an invitation.

If you expect to [lose your connection](../01-start-here/04-devices.md#if-you-go-offline), accept the invitation and open the file while you’re online.

## Let people join with a link

Use a link only if everyone it gets forwarded to may join. In **Share**, find **Link access**. Choose **Anyone with the link can view** or **Anyone with the link can edit**, then **Copy invite link** there. Check the expiry date if one is shown. Send the whole link, including everything after `#`.

When someone sends you a link, [sign in](../01-start-here/02-sign-in.md) if asked. **Join this shared file?** then names the file, its owner’s handle and whether you can edit or only view. Make sure you trust whoever sent it. Other people on the file will see your [name, handle and picture](08-open-a-link.md#join-this-shared-file). Choose **Join**, or **Not now** to decline.

## Stop sharing

**Can someone still edit after you turned off a link?** Anyone who already joined keeps their role. Changing an edit link to a view link also leaves existing editors in place.

For a file you own in Alto cloud, open **Share**. Each change takes effect as soon as Alto confirms it. **Done** closes the window.

1. Under **Link access**, choose **Only people added**.
2. Under **People**, open the role beside each person who should lose access. Choose **Remove**, or change **Editor** to **Viewer** to keep read access. Withdraw any outstanding invitations you no longer want.
3. Reopen **Share** to check the result. If you turn link access back on later, copy the new link. The old one stays off.

Changing access leaves past edits in place. People keep any copies they made. Removing someone also cuts off their agents on this file.

**Keeping link access on for others?** Changing an editor to a viewer can replace the edit link they joined through. Removing someone can replace their link too. If Alto says the old link stopped working, it stopped for everyone. Send the new link to anyone who still needs to join. People who already joined keep their own roles.

An [older link made without an account](#older-links-made-without-an-account) can’t be turned off.

Suppose you sent an edit link to Jo and Sam. Jo joined. Sam hasn’t opened it yet.

| What you do | Jo | Sam |
| --- | --- | --- |
| Leave the link on | Can edit | Can join and edit |
| Turn the link off | **Can still edit** | Can’t join |
| Then remove Jo | No access | Can’t join |

If Alto notifies you that an administrator changed someone’s access, check **People**. As the owner, you can change the role or remove them. [See who can read your files](../04-help/02-your-data.md#who-can-read-a-file).

To stop an agent and keep Jo on the file, choose **Revoke** beside the agent under [**Connected agents**](../03-ai-and-agents/06-connect-an-agent.md#revoke-access). Jo can reconnect an agent while they have access. If you change Jo to **Viewer**, their agents can have at most **Viewer** access too.

If you [opened the file to the web](#if-a-file-is-open-to-the-web), close that access separately.

## Leave a shared file

On a file someone else owns, choose **Leave** to give up your access. Your saved edits stay in the file. To come back, you’ll need access again from the owner or a working link.

## Hand a file over

Leaving a team, or closing your account? Hand the file to someone who is already on it. Everyone else keeps their role, and invite links go on working.

1. In **Share**, open the role beside that person and choose **Hand over file…**.
2. Read what goes along, then choose **Hand over**. They get everything in the file, also what only you could see.
3. They see it on **Home** and choose **Look…**, then **Take over**.

The file is theirs **a day after they accept**. Until then it stays yours, and either of you can stop it: you with **Take back** in **Share**, they with **Look…** on **Home**. From then on it counts toward their storage and they decide who is on it. You stay as an editor. Only they can hand it back.

**What changes?**

- **Its address** starts with the new owner’s handle. People on the file still get there by the old one until your account is deleted. If you’re closing it, send them the new address before that.
- **Agents connected to the file** are taken off and have to be connected again. One that has it open in an agent session goes on, with the role its person has. Git needs the new address.
- **Connections you added** come off, and invites nobody answered end.
- **Access from the open web** ends, webhook addresses too, unless the new owner keeps the file open to the web.

**What if I close my account without handing it over?** A file with an editor on it goes to an editor who can take it: people you added come first, then people who joined by a link, whoever has been on it longest. It is closed to the web, its share links are replaced, and they can pass it on to the next editor. Under **Close account** you see who that is for each file, and can choose **Delete instead**. An editor who declined the file is left out, unless they choose **I’d take it after all** in **Share** within a week; you can still hand it to them. If no editor can take it, the file is deleted with your account, and so are files in Trash and files that can’t be handed over.

**Can’t hand it over?** Files that may hold your sign-in or keys stay yours, such as those of Mail, Calendar and AI Gateway. If the other person declined, you can ask them again after a week, or once they choose **I’d take it after all** in **Share**.

## If a file is open to the web

Some apps ask to let other services reach a file without signing in to Alto. A service might send updates through a **webhook** or use Git to read the file. Only allow this for an app you trust. To let someone open the file in their browser, [invite them](#invite-someone).

To stop incoming requests, open the file’s menu in **Library** and choose **Close to the web**. Check **Get info → Access** on the same file. The **Open to the web** row should be gone.

Closing access or moving the file to Trash also invalidates temporary download addresses the app made for programs. Opening it to the web again won’t bring the old addresses back.

Check **Share** separately for people, links and [connected agents](../03-ai-and-agents/06-connect-an-agent.md#revoke-access).

## Older links made without an account

Older versions of Canvas and Markdown let you share a file without an account. **Anyone with one of those links can still open and edit the file.** Choose **Share** in it to copy the link again.

No one owns the file. Signing in won’t make you its owner. No one can remove a person or turn off the link. Removing the file from your device leaves the shared copy available. Alto deletes it after 90 days without anyone opening it. It holds about 500 KB, so a large picture can fill it.

To continue in private, start a [new board](../01-start-here/01-first-board.md#start-a-blank-board) or Markdown document in your account. Copy the text and pictures you need and [invite people by name](#invite-someone) there. The original link still opens the first file.
