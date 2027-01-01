// What the package exports: altod to run inside another program. `altod` the command is cli.ts.
import type { Altod, AltodOptions } from "./public.ts";
import { createAltod as start } from "./server.ts";

export type { Altod, AltodOptions } from "./public.ts";

/** Starts a host on `dataDir`, which one host at a time can hold. Give it an owner first: `altod init`, or unstable_owner. */
export async function createAltod(options: AltodOptions): Promise<Altod> {
  const { origin, fetch, start: wake, close, unstable_asOwner, unstable_takeFile, unstable_leaveFile, unstable_runBuild } = await start(options);
  return { origin, fetch, start: wake, close, unstable_asOwner, unstable_takeFile, unstable_leaveFile, unstable_runBuild };
}
