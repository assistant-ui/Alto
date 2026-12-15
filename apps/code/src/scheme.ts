// Light or dark as appOS has it. The shell sets it on the app's frame, which makes it this page's own
// prefers-color-scheme (workers/dashboard/src/lib/color-scheme.ts), from the first paint and live as it changes.
const DARK = "(prefers-color-scheme: dark)";

export const scheme = (): "light" | "dark" => (matchMedia(DARK).matches ? "dark" : "light");

export const onSchemeChange = (listener: () => void) => matchMedia(DARK).addEventListener("change", listener);
