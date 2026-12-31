# Move or send an app

You can give a friend your scorekeeper without publishing it. Choose what they’ll get, then send them [instructions for opening it](08-open-a-link.md).

| What they need | What to send |
| --- | --- |
| Their own copy to run | [An app file](#send-a-working-copy) (`.wbn`) |
| Code they can change | [A ZIP of your draft](#move-an-editable-draft) |
| The same board or document as you | [An invitation to that file](03-sharing.md), if the app saves shared files |

Neither download includes your game in progress. The [scorekeeper you made with Chat](../03-ai-and-agents/04-make-an-app.md) starts a new game on each screen. An app that saves games as shared files can do more. Find the game in **Library → Alto cloud** and invite your friend to edit it.

Both downloads contain code your friend can read and pass on. Check for private details and keys first.

## Send a working copy

1. In your draft, choose **More → Add to home screen**. If you already added the app, choose **Update home screen app**. Open the Home copy and test it.
2. On **Home**, right-click the app or touch and hold it. Choose **Download**. Send the `.wbn` file directly to your friend.
3. On Home, they right-click an empty part, or touch and hold it on a phone, choose **App file… → Choose a file** and pick the `.wbn`. On a computer they can also drop it onto Home. Alto adds the app to Home and opens it.

## Send a later change

Editing the draft leaves your friend’s copy alone. Use the **original draft**, choose **Update home screen app** and send a fresh download. Have them open the new file the same way. Alto recognizes it as an update. Test a visible change together, such as a new **Undo** button. If you delete the draft, you can’t update the copies you sent as a file any more, unless you [saved its release key](#update-from-another-computer). A public page stays yours: you can [publish to it again from any browser](../05-building-apps/02-publish-an-app.md#update-the-page-from-another-browser).

If your friend wants to change the code too, send both downloads. They can keep your app alongside their own version. Your updates reach only your app. Changes to their code stay in theirs.

For automatic updates, you can give people a [public app page](../05-building-apps/02-publish-an-app.md).

## Move an editable draft

Use this to continue on another computer or give someone their own starting point. If a developer will ship the app from their own editor, [move the code before the first release](../06-developer-tools/02-local-development.md#start-from-an-alto-draft).

1. In the original browser, choose **Library** and open the app. In the editor, choose **Show code**, then **Download zip** above the file list.
2. Transfer the ZIP. To update the app you already gave people from the other computer, [take its release key along](#update-from-another-computer) too.
3. On the other computer, [open the ZIP in the editor](../05-building-apps/03-fork-an-app.md#start-with-a-zip). Try a small change and check the preview.

On its own, the imported draft makes **a new app**, even if you keep the name. **Add to home screen** creates a separate copy. It can’t update the copies people got from you as a file. A public page is different: signed in to the same account, you can [update it from this draft’s app](../05-building-apps/02-publish-an-app.md#update-the-page-from-another-browser). A ZIP is safe to give to someone else: it never contains the key.

## Update from another computer

An app’s **release key** proves that an update comes from you. It’s kept in the browser you made the app in. Save it before you replace the computer or clear the browser. Nobody can restore it afterwards.

1. On Home, right-click the app or touch and hold it. Choose **Release key…**. For a draft, it’s in the **More** menu.
2. Copy the password Alto made. Choose **Save key file**, then pick the file you saved: Alto checks that it is whole and that the password opens it. Keep the `.altokey` file and the password in separate, private places. Whoever has both can send updates as you, for good: a release key can’t be changed or revoked.
3. On the other computer, open the draft’s ZIP. In the new draft, choose **More → Release key…**, pick the `.altokey` file and confirm that this is the app’s source. If you only have the `.wbn`, add it to Home first, then open the key file with **New → App file**. Alto makes a draft from the app.
4. Choose **Add to home screen**. It’s the same app as before. People who open the new `.wbn` get an update. Signed in to the same account, you can also update or take down its public page.

**If you use both computers, carry the ZIP back and forth.** An update replaces the whole app, so start each change from the newest source. After updating the Home copy, download the ZIP. On the other computer, open it as a new draft and choose **More → Release key…**. Alto has the key there already. Go on in that draft and delete the older one. Opening the other computer’s `.wbn` updates your Home copy but doesn’t change your draft.

Alto numbers each version and people keep the highest one. Someone who opens a lower one is told that they already have a newer version.

Anyone who uses the same browser profile can save the key, whichever account is signed in. A key that can be saved can also be copied by anything that runs as Alto in that browser, such as an extension you gave access to it. If somebody gives you a key, they can send updates to that app too.

If Alto says that a key can’t be saved, the app was made before this was possible. Only its original browser can update it.

If you only have the installed app, [fork a copy](../05-building-apps/03-fork-an-app.md) to see what you can edit.
