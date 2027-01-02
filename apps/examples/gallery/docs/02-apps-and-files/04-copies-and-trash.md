# Keep a copy or recover a file

If you deleted the whole file, [look in Trash](#restore-from-trash). Before a big change, [make an editable copy](#make-a-working-copy). To take your work with you, [check what you can save outside Alto](#keep-a-copy-outside-alto).

## Undo an edit

Changed the wrong paragraph or deleted a sticky note? **Keep the file open.** Choose **Undo** in the menu under the page’s name in **Pages**, or in the top bar in **Canvas**. Or press **⌘Z** on Mac or **Ctrl+Z** on Windows. **Redo** puts the change back.

On a shared file, everyone sees the result. In [Pages](../02-projects/02-pages-comments.md#work-at-the-same-time) and Canvas, Undo can remove your words while leaving a coauthor’s addition in place.

Closing or reloading the file clears those undo steps. Library doesn’t keep a version history you can restore. Some apps have their own recovery options, like [restoring a deck after an agent edit](../02-projects/04-slides-deck.md#share-the-deck).

## Make a working copy

1. In **Library**, right-click a file you own in **Alto cloud**, or touch and hold it. Choose **Duplicate**.
2. Look for the numbered copy beside the original, like *Saturday route (2)*. Open it to check the contents. Choose **Rename…** in its menu to change the name.
3. **Only you have access to the copy.** People with the old link still open the original. To work together on the copy, [share it separately](03-sharing.md#invite-someone).

The file’s data and attachments come with it. Sign-ins, schedules and agent connections stay with the original. Changes to either file won’t appear in the other.

**Can’t find Duplicate or Export?** Only the owner can use these Library commands in Alto cloud. Some apps have their own downloads. If the app has no download you can use, ask the owner for a copy.

## Keep a copy outside Alto

When the owner’s [account is deleted](../04-help/02-your-data.md#close-your-account), a file no editor can take over is gone for everyone. **Try your copy first.** If someone else will carry on the work, have them open it in their own account.

| File | What you can take with you |
| --- | --- |
| Canvas board | The owner can choose [Export data (.zip)](#export-data-zip) in Library. The archive’s `database.sql` includes the notes, their positions and pictures. You can’t reopen it as an editable board. **Duplicate** stays in the owner’s account. |
| Pages document | Even a viewer can open the page title at the top left and choose **Download → Markdown**. On a blank page in Pages, choose **Import** and pick the `.md` file to edit the writing again. **Markdown**, **Web page** and **Plain text** all leave out comments. **Web page** has the page’s pictures in it, the other two only their names. **Need the discussion?** Ask the owner for [Export data (.zip)](#export-data-zip). Search `database.sql` for comments and replies, even on resolved threads. Importing Markdown won’t put them back beside the writing. |
| Frame design | Viewers can export too. In **Layers**, select the whole frame. Under **Export**, choose [PNG or SVG](../02-projects/03-frame-export.md#save-a-picture) and press **Export**. Neither reopens as a layered Frame file. |
| Community conversation | Open the community name and choose **Download a copy**. Even guests can do this. [Bring the JSON into a new community](../02-projects/05-community.md#hand-the-conversation-to-a-new-owner) to keep the messages. Save attachments separately. |
| Uploaded file in Preview | Choose **Download** for the [original file](05-upload.md). Viewers can do this too. |
| Markdown document or Slides deck | If you can edit, choose **Edit** and copy all the text into a `.md` file. Paste it into a new document or [deck](../02-projects/04-slides-deck.md) to keep editing. Include the `---` lines between slides. |
| Stickies | Select and copy the text in each note. This saves the words without their colors or positions. |

## Export data (.zip)

A ZIP is an archive of a file you select. **Uploading it won’t restore the file or your account.** You can also [request a copy of your account information](../04-help/02-your-data.md#request-your-account-data).

1. In **Library**, right-click a file you own in **Alto cloud**, or touch and hold it. Choose **Export data (.zip)**, then **Export**.
2. Open the ZIP and read `README.txt`. Check for any attachments you expected before deleting the original.
3. Store the ZIP somewhere private. It can include data the app doesn’t normally display, including contributions from other people.

The archive can include a database, key-value data and attachments. It leaves out sign-ins, sharing settings, links and agent connections.

If the menu says **Not for this app yet**, check the app’s own export options. Some apps keep their data in an outside service.

## Find a missing file

If you took a shortcut off Home, the file can still be in **Library**. [Check the original account, browser and shared files](../04-help/03-troubleshooting.md#my-file-is-missing) before making a new copy.

## Delete a file

In **Library**, open the menu for a file you own and choose **Delete…**. Check the name and [where the file lives](02-files-and-drafts.md#check-the-location) before you confirm.

- **Move to Trash** in your Alto cloud account gives you 30 days to put the file back. Nobody can open it while it’s in Trash.
- **Delete** is permanent for a file on **This device**, a guest draft or a file you own on another host. If others use the file, they lose it too. [Keep a copy first](#keep-a-copy-outside-alto).
- **Leave** or **Remove** on someone else’s file leaves the original with its owner. [Check what access you’ll keep](03-sharing.md#leave-a-shared-file).

To take an app off Home, [hide or remove the app](01-apps.md#hide-or-remove-an-app).

## Delete a folder

Open the folder’s menu in **Library** or under **Files** in the sidebar and choose **Delete**. An empty folder goes at once. If there are files in it, or in folders inside it, Alto lists them with a tick beside each.

1. Leave the tick on files that should go to Trash. Clear it to keep a file: it moves to where the folder was.
2. Choose **Delete folder**.

Changed your mind? [Put a file back from Trash](#restore-from-trash) and its folder comes back with it.

## Restore from Trash

Alto cloud keeps deleted files for **30 days**. You can put a file back even when [file storage is full](../01-start-here/05-accounts.md#free-up-file-storage). It already counts toward your limit.

1. Open **Trash** in the sidebar, or the **Trash** tab in Library, and check the name and days remaining.
2. Before you choose **Put back**, remember that **people who had access can open the file again**. Unexpired invite links can work again too. If the app schedules work, it can resume.
3. Choose **Put back**. Look in its original folder in **Library**. If you deleted that folder, it comes back with the file, and its other files join it as you put them back. A file whose folder Alto no longer remembers goes to the top of the location. If another file took its name, look for a number after the name. An unnamed draft returns as a draft.
4. [Check **Share**](03-sharing.md#stop-sharing). You’ll need to resend pending invitations. If the file was open to the web, it stays closed to the web.

**Delete forever** in a file’s **…** menu and **Empty Trash** are permanent. They delete files for everyone. Check the list carefully. It can also include ended agent sessions.

Other people may have work in a file that only they can see, such as changes they haven’t committed in Forge. The owner and editors can’t see it. Alto says so before you delete such a file for good. After the 30 days it’s deleted without that question.

Only Alto cloud has this Trash, and only with an account. Signed out, what you delete is gone for good.
