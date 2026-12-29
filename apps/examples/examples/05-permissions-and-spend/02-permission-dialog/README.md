# The built-in dialog

Use the permission dialog that comes with `<AltoApp>`. [This site](host/src/host.tsx) supplies a free echo service, sets `permissions={{ ai: "prompt" }}` and leaves out `onPermissionRequest`.

## Try it

1. Press **Ask** in the app. The dialog appears over the frame.
2. Choose **Don’t allow**. You should see `denied`. The next attempt in this embed fails without another prompt.
3. Reload, press **Ask** and choose **Allow**. The app repeats your words.

The decision belongs to this running embed. It doesn’t grant a permission in Alto or in another visitor’s browser. If you manage the iframe directly with `embedApp`, [supply your own prompt](#/permissions).
