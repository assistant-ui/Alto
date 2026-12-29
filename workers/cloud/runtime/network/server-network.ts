// What the app's server Worker may reach for one person (AppEntry #server). It runs the build a call names. A call
// through the person's Alto shell names the build installed on their device, which installs a build that adds hosts
// only once they allow it (dashboard updates.ts), so it always runs. Any other call (the app's own DBAT call, a CLI)
// runs a build only when its alto.network adds no host to what the person allowed: the networks of the builds their
// shell ran or said they run (its own server calls, and POST /network, which the shell sends before the app's own
// calls start: runtime/backend/builds.ts uploadedBuild), together. Nothing a direct caller names ever counts as allowed.
import { addedHosts } from "../../../../packages/app-bundle/src/swbn/network.ts";

type Network = "public" | string[];
export interface NetworkKv {
  get<T>(key: string): T | undefined;
  put(key: string, value: unknown): void;
  delete(key: string): boolean;
}

const key = (user: string) => `server-allowed:${user}`;

/** The person's shell runs a build with `network`: allowed for them from now on, with what they allowed before. */
export function allowNetwork(kv: NetworkKv, user: string, network: Network): void {
  const kept = kv.get<Network>(key(user));
  if (kept === "public") return;
  if (network === "public") return kv.put(key(user), "public");
  const added = addedHosts(kept ?? [], network);
  if (added.length || !kept) kv.put(key(user), [...(kept ?? []), ...added]);
}

/** What they allowed goes: their account is deleted. */
export const forgetNetwork = (kv: NetworkKv, user: string): boolean => kv.delete(key(user));

/** Whether the person's shell ever ran a build here (people.ts). */
export const knowsNetwork = (kv: NetworkKv, user: string): boolean => kv.get(key(user)) !== undefined;

/** The hosts a build with `network` adds to what the person allowed ("public": any). None: it runs. */
export function unallowedHosts(kv: NetworkKv, user: string, network: Network): string[] {
  return addedHosts(kv.get<Network>(key(user)) ?? [], network);
}
