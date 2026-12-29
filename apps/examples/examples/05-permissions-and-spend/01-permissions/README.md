# Ask in your own UI

Ask the visitor before an embedded app uses the site’s AI. [This site](host/src/host.tsx) displays its own toolbar when `onPermissionRequest` fires and returns a promise that resolves to the person’s choice.

`"prompt"` is the default. Use `"denied"` to refuse a capability in advance. Grant one in advance only when you intend the app to use it without a prompt.

## Try it

1. Click **Ask**. In the toolbar, choose **Don’t allow**. The app shows `denied`.
2. Click **Ask** again. This site remembers your refusal for the current embed.
3. Reload the page. Click **Ask**, then **Allow**. The site repeats your prompt. No provider key is needed.

Keep a way to dismiss the prompt. In your own site, settle the promise even when the person closes your UI. To let the React component handle this, use the [built-in dialog](#/permission-dialog).
