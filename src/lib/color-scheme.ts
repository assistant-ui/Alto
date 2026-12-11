// Light or dark: the one style hint a shell (appOS's dashboard, or a site
// embedding an app with @assistant-ui/appos-host) passes to the apps it frames.
//
// One channel: CSS `color-scheme` on the iframe element, set by the shell
// for each frame. The browser makes it the framed document's
// `prefers-color-scheme` (WebKit, and Chrome from 159), from its first paint
// and live as it changes. Apps style with plain `@media
// (prefers-color-scheme: dark)` or `light-dark()`, and read it with
// matchMedia; nothing of appOS's runs for it in the app's page.

export type ColorScheme = "light" | "dark";
/** What a shell asks for: a scheme, or "system" to follow its own page. */
export type ColorSchemePreference = ColorScheme | "system";

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === "light" || value === "dark";
}

const DARK_QUERY = "(prefers-color-scheme: dark)";

/** "system" as this page sees it now: its own prefers-color-scheme. */
export function resolveColorScheme(preference: ColorSchemePreference | undefined): ColorScheme {
  if (isColorScheme(preference)) return preference;
  return typeof matchMedia === "function" && matchMedia(DARK_QUERY).matches ? "dark" : "light";
}

/**
 * Calls `onScheme` with the resolved scheme now and whenever it changes:
 * for "system", when this page's prefers-color-scheme does. Returns a stop
 * function.
 */
export function watchColorScheme(
  preference: ColorSchemePreference | undefined,
  onScheme: (scheme: ColorScheme) => void,
): () => void {
  onScheme(resolveColorScheme(preference));
  if (isColorScheme(preference) || typeof matchMedia !== "function") return () => {};
  const query = matchMedia(DARK_QUERY);
  const onChange = () => onScheme(query.matches ? "dark" : "light");
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
