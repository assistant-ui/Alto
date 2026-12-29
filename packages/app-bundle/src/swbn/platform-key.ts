// The manifest member that holds Alto's own fields (did, build, actors, server, …): "alto". A build made before the
// rename (Dec 2026) names it "appos" and stays signed as it was, so whatever reads a stored or installed build (the
// shell, the sandbox, the cloud, Mint, the CLI's resign) takes that too. A manifest that has "alto" reads it alone,
// whatever its "appos" says. Writers write "alto" and drop "appos". The build tools read a source manifest's "alto"
// only: no shim for the old name there (Simon, Dec 17).
//
// Plain TypeScript with no imports: the shell, the sandbox, the cloud, the SDK and the CLI's bundle all read it.

type Fields = Record<string, unknown>;
const isObject = (v: unknown): v is Fields => typeof v === "object" && v !== null && !Array.isArray(v);

/** The manifest's Alto fields: its "alto" member when it has one, else an older build's "appos". Undefined if neither is an object. */
export function platformFields(m: unknown): Fields | undefined {
  if (!isObject(m)) return undefined;
  const v = Object.hasOwn(m, "alto") ? m.alto : m.appos;
  return isObject(v) ? v : undefined;
}

/** `m` with `fields` as its Alto fields, under "alto", with no "appos" left. */
export function withPlatformFields<M extends Fields>(m: M, fields: Fields): Omit<M, "appos" | "alto"> & { alto: Fields } {
  const { appos: _old, alto: _new, ...rest } = m;
  return { ...rest, alto: fields };
}

// A DID document names an app's update feed (and its build floor) in a service entry of type "AltoUpdates". Documents
// from before the Alto rename say "AppOSUpdates", which readers take too.

/** The service type writers put on a DID document's updates entry. */
export const UPDATES_TYPE = "AltoUpdates";

/** Whether a DID document service entry's `type` (a string or a list) names its update feed, under either name. */
export function isUpdatesEntry(type: unknown): boolean {
  const types = Array.isArray(type) ? type : [type];
  return types.includes(UPDATES_TYPE) || types.includes("AppOSUpdates");
}
