// Light or dark: the one style hint a shell (appOS's dashboard, or a site
// embedding an app with @assistant-ui/appos-host) passes to the apps it frames.
//
// One channel: CSS `color-scheme` on the iframe element, set by the shell
// for each frame. The browser makes it the framed document's
// `prefers-color-scheme` (WebKit, and Chrome from 159), from its first paint
// and live as it changes. Apps style with plain `@media
// (prefers-color-scheme: dark)` or `light-dark()`, and read it with
// matchMedia; nothing of appOS's runs for it in the app's page.

import { onThemeChanged, shellScheme } from "./theme";

export type ColorScheme = "light" | "dark";
/** What a shell asks for: a scheme, or "system" to follow its own page (the shell's theme, src/lib/theme.ts). */
export type ColorSchemePreference = ColorScheme | "system";

function isColorScheme(value: unknown): value is ColorScheme {
  return value === "light" || value === "dark";
}

/**
 * Calls `onScheme` with the resolved scheme now and whenever it changes:
 * for "system", when the shell's theme does. Returns a stop function.
 */
export function watchColorScheme(
  preference: ColorSchemePreference | undefined,
  onScheme: (scheme: ColorScheme) => void,
): () => void {
  if (isColorScheme(preference)) {
    onScheme(preference);
    return () => {};
  }
  let last = shellScheme();
  onScheme(last);
  return onThemeChanged(() => {
    const next = shellScheme();
    if (next !== last) onScheme((last = next));
  });
}
