# Alto for iPhone

Alto as it is on the web, in an app: one full-screen `WKWebView` on https://alto-os.com, and what a page can't do itself.
The screens are web, so a deploy of Alto updates the app.

```sh
brew install xcodegen
apps/ios/run.sh                          # builds it and opens it in a simulator of its own
apps/ios/run.sh http://localhost:10031   # the same on a local Alto (pnpm dev, pnpm sandbox)
```

`project.yml` is the project: XcodeGen makes `Alto.xcodeproj` and `Info.plist` from it, and neither is committed.

## How it works

- **App-bound domains.** WebKit gives an app's web view service workers only on the domains in `WKAppBoundDomains`, with
  `limitsNavigationsToAppBoundDomains` on. Apps run on service workers, so without both none opens. The app frames'
  own domain needs no entry. The list is fixed in the build, so the app can't open an Alto on another domain.
- **Sign-in** (`sign-in.swift`) is in the system's browser sheet, not the web view. It is the hand-off an Alto on the Home
  Screen uses (the dashboard Worker's hand-off): copy the code the sheet shows, close it, and paste the code in the app.
  The code can't come back by `alto://`: another app could start a hand-off and catch it.
- **Links.** `alto://<path>` opens that page of Alto, if it is one `Origin.opens` lists: any app can send a link, and it opens signed in. A new window an app's frame asks for goes the same way. Links to other sites open in a Safari sheet over the app.
  Both the iPhone app and the Mac preview ask the system to open `mailto`, `tel`, `sms`, `facetime` and `maps` links.
- **Files.** Pickers are the system's. A file an app hands over (a link with `download`) opens the share sheet, with Save to
  Files (`downloads.swift`). A `.wbn` opened from Files, Mail or AirDrop runs, as one opened with Alto installed on a computer.
- **Coming back.** The page comes back where it was when iOS ended the app, or the page's process, in the background. With
  nothing to show there is a screen that says so and tries again by itself.
- **No bridge for apps.** The native side's one script message is in a content world of its own, which no page can reach.

## Not yet

- Connecting GitHub and other services, and signing in to another host, leave Alto's page for another site and come back,
  which this web view can't do. The app says it needs a browser.
- No notifications: a web view has no web push, so they need Apple's.
- Sign-in without pasting a code, and https://alto-os.com links that open in the app. alto-os.com
  already names this app (the dashboard Worker's hand-off NATIVE_APPS), as it does the chat app, which signs in this way
  (`apps/ios-chat`). Links also need `applinks` in the hand-off's APP_SITE_ASSOCIATION.
