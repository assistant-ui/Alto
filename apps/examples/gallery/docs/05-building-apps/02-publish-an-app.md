# Publish an app

Publishing gives **anyone** a way to get your app and future updates. To give it to one person, [send a working copy or an editable draft](../02-apps-and-files/06-send-an-app.md). To work together on the same document or board, [share that file](../02-apps-and-files/03-sharing.md).

## Check the version you’re sending

- **Will a developer ship updates with the CLI?** [Move the code to a project folder](../06-developer-tools/02-local-development.md#start-from-an-alto-draft) before sending the first copy. A CLI release can’t update this page or the app people got from it.
- Publishing is easiest from the original draft and Home copy in this browser. [Saving a ZIP](../02-apps-and-files/06-send-an-app.md#move-an-editable-draft) backs up the code, and with it you can [update the page from another browser](#update-the-page-from-another-browser). To also update copies you sent as a file, [save the release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer).
- Open the draft’s **More** menu. Choose **Add to home screen** the first time, or **Update home screen app** after changes. Open the app from **Home** to test the version that will go out.
- Test it with an empty state. Your own files and settings stay behind. Data you wrote into the code or bundled as assets goes with it.
- Assume anyone can read every file in the bundle. Remove keys, private links, personal test data and material you can’t distribute. Review generated code and dependencies too.
- Explain what the app sends to outside services. If it collects personal information, include a privacy policy as required by [Alto’s terms](https://alto-os.com/terms).

## Publish the first version

1. [Sign in](../01-start-here/02-sign-in.md) on the device where you made the app.
2. On Home, right-click the app or touch and hold it. Choose **Publish…**.
3. Check **Your public name** if prompted. This is your Alto handle. Changing it here also changes the name in your file addresses. [Read how handles work](../01-start-here/05-accounts.md#give-someone-your-handle).
4. Choose **Publish**. When Alto shows the published page, choose **Copy link**. Open that link and check the name and publisher before sending it.

The page is under your name on `alto.town`. Share the link Alto gives you. Publishing a page doesn’t guarantee a listing in Explore.

## Send an update

Suppose you published a scorekeeper and now want to add an **Undo** button. The draft, the copy on Home and the version people can download change at different times.

<!-- update-example -->

| Where does Undo appear? | Draft | Home | Public page |
| --- | --- | --- | --- |
| 1. Edit | Has Undo | Original | Original |
| 2. Update Home | Has Undo | Has Undo | Original |
| 3. Publish | Has Undo | Has Undo | Has Undo |

1. On the computer where you made the app, open the original in **Library**. Make the change and test it. If someone sent you code, copy their edits into the original files under **Show code**. Opening a ZIP creates a separate draft.
2. Choose **More → Update home screen app**. Open the app from Home and check the new button works.
3. On Home, open **Publish…** on that same app and choose **Publish update**. Check its page.

Existing users get the update when Alto checks for it. Test with files made by the earlier version too.

Each published version counts toward your [app storage](../01-start-here/05-accounts.md#see-what-takes-up-space). So do apps with a backend that Alto uploads when you run them. Open your account in **Manage accounts** and check **App builds** to see how much you’ve used or request more space.

If **Publish…** is missing, check that this is the installed app made or forked on this device. Simply adding someone else’s app or importing a bundle doesn’t make you its publisher.

## Update the page from another browser

Your page belongs to your account, so you can update it from any browser you’re signed in to, without the one you first published from.

1. Get the app onto Home there: [open the ZIP of its code](03-fork-an-app.md#start-with-a-zip) as a draft and choose **More → Add to home screen**.
2. On Home, open **Publish…** on that app. If you already have a page with the app’s name, Alto says so. Check the address, then choose **Update that page**. **Publish as a new page** leaves the old page alone and gives this app an address of its own.
3. If the name differs, choose **Update a page you already have instead** and pick the page.

The address stays, and everyone who got the app from the page gets this one as their next update. Alto takes whichever browser published last and doesn’t combine changes, so start from your newest code. To undo an update, add **Mint** from [Explore](https://alto-os.com/explore), open the app under **Your apps** and choose **Go back** beside the version before. A page that another app in the same browser is published as isn’t offered: open **Publish…** on that app. People who got a `.wbn` file directly from you need an update signed with the [release key](../02-apps-and-files/06-send-an-app.md#update-from-another-computer).

## Take the page down

Open **Publish… → Take down…** and read the confirmation. **Take down** removes the page and stops new downloads from it. People who already have the app keep their copies. You can publish again later.

If you no longer have the browser or draft you published from, sign in to the account you published with and add **Mint** from [Explore](https://alto-os.com/explore). In Mint, under **Your apps**, open the **More** menu beside the app and choose **Unlist**. It does the same as **Take down**. **List again** brings the page back. If you can’t sign in to that account any more, email [contact@assistant-ui.com](mailto:contact@assistant-ui.com) with the page’s address, from the account’s email.

If a published build included a private key, revoke it with the provider immediately. Taking down the page or publishing a fixed build can’t recall the old one.
