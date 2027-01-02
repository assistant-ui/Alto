# Review app permissions

Check the app name, publisher and action on the prompt. Give the app the access it needs for the task you’re doing. If a request surprises you, decline it.

## Change your answer

Open the account menu and choose **Settings → App permissions**. Find the app and the permission.

- **Turn off** stops future use of that permission.
- **Ask again** clears your decision. Go back to the app and repeat the action to see the question again.
- **Allow**, where shown, gives access directly. Use **Ask again** to review a daily limit or choose what to share through a connection.

You can also open **App info** from the app’s menu on Home. If Alto says a choice is waiting to save, check your connection and confirm the change in Settings before relying on it on another device.

## What the prompt means

| Request | What the app can do if you allow it |
| --- | --- |
| AI | Send text and files to your configured AI service. [Check what you pay](03-ai-and-voice.md#control-spending). |
| Google for providers without a key | Let Google answer instead when the app asks for a provider without a key. Use **Allow** or **Turn off** on this row. Check [which provider can fill in](03-ai-and-voice.md#use-another-provider). |
| Microphone | Use your microphone while open. Your browser may also ask for permission. |
| Names of files, apps and chats | List names, including items shared with you, and link to them. Reading contents requires separate access. |
| Clipboard | Read what you’ve copied while using the app, starting the next time it opens. |
| Local network | Try to reach devices on your network, such as a home server. |
| Notifications | Send alerts to devices where you’ve enabled notifications. These may appear on a lock screen. |
| Agent sessions | Ask to start a coding agent with the file open, see your sessions on that file and end ones the app started. Once you start one, the app can read that whole conversation, give the agent more work and stop it, without asking you again. The agent is told which messages the app wrote, and that they aren’t yours. What the agent reads in your other files or on its host can show up there. |

**Sharing a file with a person** and **giving an app permission** are separate decisions. Removing a person from a file doesn’t change the app’s permissions. If you connected an [external assistant to a file](06-connect-an-agent.md#revoke-access), revoke it in **Share**. Turning off a permission can’t recall information already sent. [What apps can see](../04-help/02-your-data.md).

## Connect an outside service

Under **Settings → Connections**, choose the service and **Connect**. Complete its sign-in, return to the app and try the action again. You can be connected to a service and still decline an individual app’s request to use it.

- For **GitHub**, check whether the app asks to read or also change repositories, issues and pull requests. For a private repository, its owner may need to install Alto’s GitHub App and include that repository.
- An **Atmosphere** grant lets the app publish the record types it names, including changes and deletions. Other people can see the published records.
- For a **server** requested by an app, check the address and look for a file name in the prompt. If it names a file, **its owner and editors can use your connection through the app**. They can ask the app to act on that server without seeing your key. Only connect an account you intend to use that way.

To block one app’s access to GitHub or Atmosphere, use **App permissions**. To disconnect the service from Alto, go to **Settings → Connections → Disconnect**.

For a custom server, look under **Servers** in **Connections**. If you added it, you can see how often people used it through the file. You or the file owner can choose **Remove**. The file also loses the connection if you leave or can no longer edit it.

Some apps also let you **sign a file in** to an outside service. That account can keep working for the file when you close the app. As the owner, check what the app will bring into the file and who you’ve [shared it with](../02-apps-and-files/03-sharing.md). To end that file’s sign-in, sign out inside the app. **Settings → Connections** manages your other connections.
