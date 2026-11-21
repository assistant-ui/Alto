export type ColorScheme = "light" | "dark";
declare function get(): ColorScheme;
/** Calls `fn` with the new scheme on every change. Returns an unsubscribe. */
declare function onChange(fn: (scheme: ColorScheme) => void): () => void;
/**
 * Whether the SDK keeps <html>'s "dark" class and color-scheme in step
 * (default true). false leaves them as they are: style from get() and
 * onChange() yourself. Same as <html data-appos-theme="manual">.
 */
declare function autoApply(on: boolean): void;
export declare const theme: {
    get: typeof get;
    onChange: typeof onChange;
    autoApply: typeof autoApply;
};
export {};
