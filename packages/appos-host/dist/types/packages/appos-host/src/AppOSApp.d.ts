import { type CSSProperties } from "react";
import { type EmbedOptions } from "./embed";
export interface AppOSAppProps extends Omit<EmbedOptions, "src"> {
    /** The bundle: a signed .swbn (URL or bytes) or an unsigned .wbn URL on this site. A new value reloads the app. */
    src: EmbedOptions["src"];
    className?: string;
    style?: CSSProperties;
    /** The frame's accessible name. Default: the app's name. */
    title?: string;
}
/**
 * An appOS app in a sandboxed frame, with this page as its shell. `services`
 * answer its capability calls; `permissions` are the defaults ("prompt" when
 * missing). Without onPermissionRequest, a "prompt" shows a small built-in
 * question over the frame. `colorScheme` ("light", "dark", default
 * "system") is the app's light or dark; pass the site's theme to have the
 * app follow it. Changing services, permissions, colorScheme or callbacks
 * doesn't reload the app; changing `src` or `sandbox` does.
 */
export declare function AppOSApp({ src, sandbox, className, style, title, ...live }: AppOSAppProps): import("react").JSX.Element;
