/** "0.0.1 (3)", "build 3", "1.0.0", or undefined when nothing usable came. */
export declare function releaseText(details: Record<string, unknown>): string | undefined;
/** The sheet's text for update-required. Never prints a missing version. */
export declare function updateRequiredText(appName: string, details: Record<string, unknown>): string;
/**
 * The sheet for upgrade-pending / upgrade-denied. The owner (`canApprove`) gets
 * Approve (and Deny while it is pending); anyone else gets the server's words.
 */
export declare function upgradeSheet(appName: string, code: "upgrade-pending" | "upgrade-denied", message: string, details: Record<string, unknown>): {
    title: string;
    text: string;
    actions: ("approve" | "deny")[];
};
