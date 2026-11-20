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
  return runs ? `This actor runs ${appName} ${runs}. Update to join.` : `This actor needs a newer ${appName}. Update to join.`;
}
