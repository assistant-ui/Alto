// Light or dark: the one style hint a shell (appOS's dashboard, or a site
// embedding an app with @assistant-ui/appos) passes to the apps it frames.
//
// Two channels, both set by the shell for each frame:
//   - CSS `color-scheme` on the iframe element. WebKit maps it onto the
//     framed document's `prefers-color-scheme`; Chromium (156-158) doesn't.
//   - The message { type: "appos:color-scheme", scheme: "light" | "dark" },
//     after appos:ready (the boot page keeps it for the app's first paint),
//     after every app document load, and on every change. The sandbox's
//     agent (sandbox/src/inject.ts) applies it in the app's page.

export type ColorScheme = "light" | "dark";
/** What a shell asks for: a scheme, or "system" to follow its own page. */
export type ColorSchemePreference = ColorScheme | "system";

export const COLOR_SCHEME_MESSAGE = "appos:color-scheme";

export function isColorScheme(value: unknown): value is ColorScheme {
  return value === "light" || value === "dark";
}

export function colorSchemeMessage(scheme: ColorScheme) {
  return { type: COLOR_SCHEME_MESSAGE, scheme };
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
