// alto.network across updates. An update that lists a host its installed build doesn't (or "public" where that
// build listed hosts) widens what the app's backend may reach: it waits for the owner's OK, on a device
// (workers/dashboard/src/apps/updates/updates.ts) and in the cloud (workers/cloud/runtime/runner/app-runner.ts #upgradeTo). One that lists the same hosts or
// fewer installs as any update does.

type Network = "public" | string[] | undefined;

/** A host as compared: lowercase, no trailing dot. */
const hostKey = (h: string) => h.trim().toLowerCase().replace(/\.$/, "");

/** The hosts `next` may reach that `installed` may not: "public" for any public host. Empty when `next` isn't wider. */
export function addedHosts(installed: Network, next: Network): string[] {
  if (installed === "public") return [];
  if (next === "public") return ["public"];
  const had = new Set((installed ?? []).map(hostKey));
  return [...new Set((next ?? []).map(hostKey))].filter((h) => !had.has(h));
}

/** addedHosts as the owner's question names them. */
export const hostsText = (hosts: string[]): string => (hosts.includes("public") ? "any public website" : hosts.join(", "));
