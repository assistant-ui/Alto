# Use Alto on another device

Open [alto-os.com](https://alto-os.com/) in a browser on your phone or computer. To pick up a file you started elsewhere, first check where you saved it.

## Pick up where you left off

1. On the first device, open **Library → Alto cloud**. Look for your file there. If it’s under [**This device**](../02-apps-and-files/02-files-and-drafts.md#check-the-location), [move the board into your account](02-sign-in.md#bring-a-board-with-you) in that browser first.
2. [Sign in](02-sign-in.md) on the second device with the same account. Open **Library** and look under the same account or host.
3. Open the file and check your last change.

| Comes with your Alto account | Stays in the original browser |
| --- | --- |
| Files in **Alto cloud** and files shared with you there | Files under **This device** |
| Your Home layout | [Editable apps](../02-apps-and-files/06-send-an-app.md#move-an-editable-draft) in **Library** |
| The built-in AI key you saved to your account | A key you only saved on that device |

Seeing an icon on Home doesn’t tell you where the file is. If you no longer have the first device, check **Library**. Alto can’t recover a file that only existed on the old device.

Changes you haven’t committed in Forge are on your other devices too, and only you see them.

Once you’ve checked the change, you can put the first device away. A [coding agent running on your Mac](../03-ai-and-agents/05-agents.md#start-from-a-phone-or-browser) needs the Mac online if you want to reach it from your phone.

## If you go offline

Before you lose Wi-Fi or mobile service, sign in, [accept any invitation](../02-apps-and-files/03-sharing.md#open-an-invitation) and open the file. A cloud file may need a connection just to open.

Some apps let you keep editing while disconnected. **Keep the tab open.** Closing or reloading it can lose changes that haven’t reached the file. Signed in, Canvas and Stickies keep such changes in that browser for a day and send them when you open the file again there. Safari forgets them when you quit it.

In Canvas, wait for **Generate board** to finish and the board to reconnect before you close the tab. When you reopen the board, Canvas won’t resend unsaved parts of an AI drawing.

In Pages, Canvas and Slides, **Offline** means the app is trying to reconnect. If you see **Disconnected**, choose **Try again** once you’re online. Wait for the message to clear, then check your last change on a second device or ask a coauthor to check it. [See how Pages combines edits](../02-projects/02-pages-comments.md#work-at-the-same-time).

## Before you lend someone your phone

Anyone using the same browser can open files under **This device**, even after you sign out. The same goes for a draft made without an account, until it’s deleted. For a private guest board, [move it to your account](02-sign-in.md#bring-a-board-with-you) first. Check that you can open it in **Alto cloud** and that it’s gone from **This device**. Then sign out.

If private work still lives in that browser, give your friend a separate profile or keep the phone with you. [Check local copies, app drafts and AI keys](../04-help/02-your-data.md#leave-a-shared-computer).

## Add Alto to an iPhone or iPad

**Started a board in Safari?** [Move it to your account](02-sign-in.md#bring-a-board-with-you) there first. The new icon [can keep your sign-in](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/), but it won’t copy files under **This device**. If a board is missing under the icon, reopen Safari in the original profile. Keep its data until you’ve checked the board in **Library → Alto cloud**.

In Safari, open [Alto](https://alto-os.com/). Tap **Share** in the toolbar or page menu, then **Add to Home Screen**. Leave **Open as Web App** on if shown and tap **Add**. [Apple’s illustrated steps](https://support.apple.com/guide/iphone/iphea86e5236/ios) show where to look.

Open the new icon and sign in if asked. If Safari opens, check that you started the request, then tap **Continue**. If Safari shows a code, copy it, switch back to the Alto icon, paste the code and tap **Sign in**. Only paste it into the sign-in screen you just opened. Never send it to anyone.

## Add Alto to Android

Open [Alto](https://alto-os.com/) in Chrome. In the three-dot menu, look for **Install and create shortcut**, then choose **Install**. Follow [Chrome’s installation steps](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en) if the options look different. Open Alto from its new icon and check your account.

## Get the Mac app

[Download Alto for Mac](https://alto-os.com/mac) on a Mac with Apple silicon and macOS 13.5 or later. Open the download and drag **Alto** into **Applications**. Open it from there so it can update.

Choose **Sign in**. Your browser opens and brings you back to the app. Check the email address before you confirm. You can use the Mac app even if your account can’t [run coding agents](../03-ai-and-agents/05-agents.md) yet.

## Choose where notifications appear

1. Sign in on the device where you want alerts. Open **Settings → Notifications**. On iPhone and iPad, use the Home Screen icon.
2. Next to **This device**, choose **Turn on**. Allow notifications in the browser or device prompt too.
3. Check **Settings → App permissions** for the individual app. Recent notices also appear in Alto: choose the bell beside **Search**.

Notifications may show on the lock screen. Choose **Turn off** to stop them here.

## If you lose a device

If you still have the computer and just want to sign out, [leave a shared computer](../04-help/02-your-data.md#leave-a-shared-computer) instead.

1. Use your device’s lost mode or remote lock if available. See the steps for [iPhone and iPad](https://support.apple.com/en-us/101593) or [Android](https://support.google.com/accounts/answer/6160491?hl=en). If someone else could use your Alto account, [contact us privately](mailto:contact@assistant-ui.com).
2. On a device you trust, open [your assistant-ui account](https://accounts.assistant-ui.com/account#sessions). If you’re signed out, [sign in without the missing phone](02-sign-in.md#sign-in-without-your-passkey). Under **Signed in now**, find the lost device and choose **Sign out**. Under **Ways to sign in**, delete any passkey that only the lost device has. **Alto cloud can keep working there for about an hour.** Data already on the device stays there.
3. If you paired it with a Mac for coding agents, on that Mac open **Settings → Agents → Open Agents**, then **This Mac → Devices**. **Remove** the lost device and [check running sessions](../03-ai-and-agents/05-agents.md#stop-work). On a server, `alto-agent-host devices` lists it and `alto-agent-host devices remove <code>` takes it off.
4. If you [added another host](05-accounts.md#add-a-different-host), ask its operator to sign the device out there too. If you run `altod`, use `node packages/altod/src/cli.ts devices` in your Alto checkout. Match the sign-in by date and run `node packages/altod/src/cli.ts revoke <device>` with its ID. If you set `--data` at startup, use it with both commands.
5. If you ever typed an Anthropic or ElevenLabs key into Alto on it, delete that key at Anthropic or ElevenLabs. It could still be on the device.
6. In Alto, **Settings → Notifications → Lost a device?** links back to your account. Under **Your devices**, choose **Stop notifications** next to the lost device. This step only stops alerts.

If you still have the computer but someone else will use it, [sign out and check what stays behind](../04-help/02-your-data.md#leave-a-shared-computer).
