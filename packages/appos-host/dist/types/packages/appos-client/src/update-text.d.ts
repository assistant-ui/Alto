/** "0.0.1 (3)", "build 3", "1.0.0", or undefined when nothing usable came. */
export declare function releaseText(details: Record<string, unknown>): string | undefined;
/** The sheet's text for update-required. Never prints a missing version. */
export declare function updateRequiredText(appName: string, details: Record<string, unknown>): string;
