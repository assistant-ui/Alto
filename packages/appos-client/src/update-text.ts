// The upgrade sheet's words.

/** "0.0.1 (3)", "build 3", "1.0.0", or undefined when nothing usable came. */
function releaseText(details: Record<string, unknown>): string | undefined {
  const version = typeof details.version === "string" && details.version.trim() ? details.version.trim() : undefined;
  const build = typeof details.build === "number" && Number.isInteger(details.build) && details.build > 0 ? details.build : undefined;
  if (build === undefined) return version;
  return version ? `${version} (${build})` : `build ${build}`;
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
  // The hosts the newer build's backend may reach that this one's may not (appos.network).
  const reaches = Array.isArray(details.reaches) ? details.reaches.filter((h): h is string => typeof h === "string") : [];
  const reach = reaches.length ? ` The new version wants to reach ${reaches.includes("public") ? "any public website" : reaches.join(", ")}.` : "";
  return {
    title: `Update ${appName}?`,
    text: `${runs ? `This file runs ${appName} ${runs}. ` : ""}Approve ${wants} to update it for everyone.${reach}`,
    actions: code === "upgrade-pending" ? ["deny", "approve"] : ["approve"],
  };
}
