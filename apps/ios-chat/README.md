# Countermelody, an iPhone app for Alto

Chat with your agents on your iPhone, and open the files they work on. It is a client for [Alto](https://alto-os.com). Everything but an open file is native SwiftUI; a file opens in its Alto app, in a web view.

## Run it

You need Xcode 27 and XcodeGen (`brew install xcodegen`).

```sh
apps/ios-chat/scripts/run.sh                          # against alto-os.com
apps/ios-chat/scripts/run.sh http://localhost:10031   # against pnpm dev and pnpm sandbox
```

The script builds the app and opens it in a simulator called `alto-ios-chat`, which it makes the first time. `ALTO_SIMULATOR` names another one. Only a Debug build may talk to localhost.

## How it works

- **Sign-in** (`AppModel.signIn`) opens Alto's own sign-in in the system's sheet, which has Safari's cookies and passkeys, and takes the answer back at an https address of alto-os.com, which iOS gives to no other app (`workers/dashboard/handoff.ts` says why it is never a scheme). A local Alto has no such address: there a Debug build asks for the code the sheet shows.
- **The sign-in** (`AltoServer`) is Alto's web session. The app keeps it in the Keychain, gives an open file's page a copy, and takes back what the page renews: Alto accepts each refresh token once.
- **Chats** are the person's agent sessions on their Agentbase hosts, read as the Agents page reads them (`workers/cloud/agent-sessions-routes.ts`). `Transcript` reads the messages out of the agent's own log.
- **A file** (`FileView`) is Alto's page for it, at `/a/<app>/<file>`. The web view is limited to app-bound domains: without that, iOS gives a page no service workers and no Alto app opens. Apps get nothing from the native side.
- **Apps** lists the apps the person has files in. It is not a store.

The app's name is `ALTO_APP_NAME` in `project.yml`. The bundle id, `com.alto-os.chat`, has no name in it. The icon is a plain letter for now, in orange so it isn't taken for Alto's beside it.
