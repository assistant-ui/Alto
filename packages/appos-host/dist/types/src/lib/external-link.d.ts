export declare const OPEN_EXTERNAL = "appos:open-external";
/** The URL to open: https, or http on a loopback host. Anything else (javascript:, data:, blob:, file:) is refused. */
export declare function externalUrl(value: unknown): string | undefined;
/** Opens `url` as a fresh top-level page: no opener, no referrer. Returns false when the URL was refused. */
export declare function openExternal(value: unknown, open?: typeof window.open): boolean;
