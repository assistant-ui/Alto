# Manage your account and storage

Open the account menu, then **Manage accounts**. Each account belongs to a host, the service that keeps your files. Most people only need **Alto Cloud**. Choose an account to open its settings.

## Give someone your handle

Open your **Alto Cloud** account and look for **Handle**. Give a friend your `@handle` so they can [invite you to a file](../02-apps-and-files/03-sharing.md). You can also choose **Copy** next to your **Alto ID**. You never need to send a sign-in code.

Your handle is also the address of your page: `alto-os.com/` and then your handle. To open it, choose your name at the top of the account menu. It has your picture, your name and your files. Other people have to sign in to see it, and find only the files you share with them.

Check **Others see** before sharing your handle. Anyone signed in who looks it up can see your display name and picture. Alto leaves out your email address, but it may be part of your name. Choose **Change name or photo** to edit your assistant-ui profile. Changing your handle leaves both in place.

Your first handle is based on your email address. To pick one you’re happy to share, choose **Change** beside **Handle**, enter a new handle and choose **Save**. Use 2–32 letters from a to z, numbers or single dashes. Start and end with a letter or number. Some names are reserved.

You can change it once every 30 days. Your previous handle stays yours. Old file addresses still work, and an old public address on alto.town can lead people to your new handle.

## See what takes up space

Open your **Alto Cloud** account and check **Storage**. During the developer preview, the [file allowance](https://alto-os.com/terms) is **2 GB**. It includes files you own, attachments and **Trash**. Files others share with you don’t count.

- **One file is full.** If you have account space left, the app may offer to give this file more room.
- **App builds are full.** Once you’ve uploaded a build, **App builds** shows a separate **2 GB** allowance. It covers versions you publish and apps with a backend that Alto uploads when you run them. You can’t delete individual builds to free up space. Email [contact@assistant-ui.com](mailto:contact@assistant-ui.com) for more room.

## Free up file storage

1. In **Library**, [export the data](../02-apps-and-files/04-copies-and-trash.md#export-data-zip) of anything you want to keep. Check the download. The ZIP won’t reopen as the original Alto file.
2. Choose **Delete…** on files you own and no longer need. Confirm the move to Trash. Removing a Home icon won’t free space.
3. **Trash still counts** for up to 30 days. To free space now, open **Trash** in the sidebar and choose **… → Delete forever** on just the files you checked. This permanently deletes them for everyone. Check **Storage** again.

## Add a different host

**Experimental.** If you run an Alto host or have an account on one, you can keep files there. Use a host you trust with their contents. Ask its operator about backups, deletion and sharing. The host you can run yourself, `altod`, is for one person: you can’t share a file there, and apps on it get no live sockets and no notifications yet.

**Is the host on this computer?** Safari can’t use an address such as `http://localhost:8787` from alto-os.com. Chrome can: choose **Allow** when it asks whether Alto may reach this computer. An `https` address works in both, and from your other devices. For `altod`, [its guide](https://github.com/assistant-ui/alto/blob/main/packages/altod/README.md#4-https-in-front) shows how to put HTTPS in front.

1. In **Manage accounts**, choose **Add account → Custom…**. Enter the address the host gave you, such as `home.example.com` or `you@home.example.com`.
2. Choose **Continue**. Check the site, sign in there and approve Alto. If Alto couldn’t reach the host before you allowed it, choose **Continue** again.
3. Back in **Manage accounts**, open the new account and choose **Make default** to put new files there. Existing files stay where they are. You can change the default back at any time.
4. Open **Canvas** and choose **New**. Check that **Keep it on** names the host, or pick it there. Then choose **Create**. Add a note and close the tab.
5. In **Library**, open the host. Reopen the board and look for your note. If it opens beside Library, choose **Open here** for the full window.

**Sign out** in an account’s settings disconnects this device from that host. Signing out of Alto Cloud leaves other hosts connected. If you [lose a device](04-devices.md#if-you-lose-a-device), end its sign-in on each host.

## Close your account

[Check shared files and published apps before you ask for closure](../04-help/02-your-data.md#close-your-account). If you just want [a copy of your account data](../04-help/02-your-data.md#request-your-account-data), you can request it and keep using Alto.
