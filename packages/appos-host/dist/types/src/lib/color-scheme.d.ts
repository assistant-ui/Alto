export type ColorScheme = "light" | "dark";
/** What a shell asks for: a scheme, or "system" to follow its own page. */
export type ColorSchemePreference = ColorScheme | "system";
export declare const COLOR_SCHEME_MESSAGE = "appos:color-scheme";
export declare function isColorScheme(value: unknown): value is ColorScheme;
export declare function colorSchemeMessage(scheme: ColorScheme): {
    type: string;
    scheme: ColorScheme;
};
/** "system" as this page sees it now: its own prefers-color-scheme. */
export declare function resolveColorScheme(preference: ColorSchemePreference | undefined): ColorScheme;
/**
 * Calls `onScheme` with the resolved scheme now and whenever it changes:
 * for "system", when this page's prefers-color-scheme does. Returns a stop
 * function.
 */
export declare function watchColorScheme(preference: ColorSchemePreference | undefined, onScheme: (scheme: ColorScheme) => void): () => void;
