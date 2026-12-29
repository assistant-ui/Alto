# Light and dark

Let someone change the theme of your site while they work in an embedded app. [The site](host/src/host.tsx) sets `colorScheme` on `<AltoApp>`. The default, `"system"`, follows the page’s color preference.

[The app](app/main.tsx) uses the `prefers-color-scheme` media query for styles. A `matchMedia` listener updates the label when the preference changes.

## Try it

Select **light** and **dark** above the app. The sun and moon and the colors inside the frame should change without a reload. Select **system** to follow your device again.

If the label stays the same, try a current version of Safari or Chrome. In some browsers an embedded page follows the system preference even when the site sets a different one. Keep both themes readable.
