# Without React

Use `embedApp(iframe, options)` to run an Alto app in an iframe your own page creates. Both the site and the app in this project use plain TypeScript.

[The site](host/src/host.ts) shows the name once `onVerified` fires. `onLoad` tells you the app’s page has loaded. If startup fails, `onError` provides a code and a message.

The site passes a candidate’s name and hours as JSON in `data`. [The app](app/main.ts) uses `alto.onData` to draw each week. The site fits the frame to the list with `onHeight`. These calls are experimental.

To let the person pick a week, you can call [`alto.answer({ week: 2 })`](#/app-sdk/send-an-answer) from a button in the app and receive it in the site’s `onAnswer` callback (experimental).

## Try it

1. Wait for **No framework**. The app prints its own address inside the frame. Compare it with the address in the browser bar.
2. Press **Grace Hopper**, then **Ada Lovelace**. The list changes height. The draw count keeps going because the app hasn’t reloaded. Press the same name twice and the count stays put.
3. Press **Dark** on the site. In a browser that supports embedded color schemes, the message inside the app changes to **dark mode**. Press **Light** to switch back.

`update()` replaces the live options. Keep the old options and spread them into the new object so you keep your callbacks. Call `destroy()` when removing the frame. See [embed options](#/embed-options) for the settings that need a new embed.
