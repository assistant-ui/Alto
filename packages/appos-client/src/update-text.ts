// The "Update to join" sheet's words. No DOM, so the tests import it.

/** "0.0.1 (3)", "build 3", "1.0.0", or undefined when nothing usable came. */
export function releaseText(details: Record<string, unknown>): string | undefined {
  const version = typeof details.version === "string" && details.version.trim() ? details.version.trim() : undefined;
  const build = typeof details.build === "number" && Number.isInteger(details.build) && details.build > 0 ? details.build : undefined;
  if (build === undefined) return version;
  return version ? `${version} (${build})` : `build ${build}`;
}

/** The sheet's text for update-required. Never prints a missing version. */
export function updateRequiredText(appName: string, details: Record<string, unknown>): string {
  const runs = releaseText(details);
  return runs ? `This live file runs ${appName} ${runs}. Update to join.` : `This live file needs a newer ${appName}. Update to join.`;
}

/**
 * The sheet for upgrade-pending / upgrade-denied. The owner (`canApprove`) gets
 * Approve (and Deny while it is pending); anyone else gets the server's words.
 */
export function upgradeSheet(
  appName: string,
  code: "upgrade-pending" | "upgrade-denied",
  message: string,
  details: Record<string, unknown>,
): { title: string; text: string; actions: ("approve" | "deny")[] } {
  if (details.canApprove !== true) {
    return { title: code === "upgrade-pending" ? "Waiting for the owner" : "Update declined", text: message, actions: [] };
  }
  const runs = releaseText({ version: details.running, build: details.runningBuild });
  const wants = releaseText({ version: details.requested, build: details.requestedBuild }) ?? "the newer version";
  return {
    title: `Update ${appName}?`,
    text: `${runs ? `This file runs ${appName} ${runs}. ` : ""}Approve ${wants} to update it for everyone.`,
    actions: code === "upgrade-pending" ? ["deny", "approve"] : ["approve"],
  };
}
