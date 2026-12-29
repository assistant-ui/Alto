// alto.town: a person's public name is <handle>.alto.town, the host in the DIDs of the apps they publish:
// did:web:<name>.alto.town:apps:<app>, whose page is https://<name>.alto.town/apps/<app>. An app keeps the DID it was
// first published under when its person's name changes. No Workers imports: the shell reads one with what wrote it.
//
// Only pages Alto draws are ever served on alto.town (workers/town): no file, script or markup of a person's.
import { HANDLE_RE } from "../dashboard/src/lib/handles.ts";
import { SLUG } from "./apps/publishing/mint-did.ts";

export const TOWN = "alto.town";

/** The page of a person, or of their app: its DID document and feed are under the app's. */
export const townPage = (name: string, app?: string) => `https://${name}.${TOWN}${app ? `/apps/${app}` : ""}`;
export const townDid = (name: string, app: string) => `did:web:${name}.${TOWN}:apps:${app}`;
export const townFeed = (name: string, app: string) => `${townPage(name, app)}/updates.json`;

/** Whether `name` could be someone's: a handle (handles.ts), one DNS label. */
export const isTownName = (name: string): boolean => HANDLE_RE.test(name) && !name.includes("--");

/** A path on <name>.alto.town: the person's page, an app's, or an app's file. Undefined for any other. */
export function parseTownPath(pathname: string): { app?: string; file?: "did.json" | "updates.json" } | undefined {
  if (pathname === "/") return {};
  const m = /^\/apps\/([^/]+)(?:\/(did\.json|updates\.json)?)?$/.exec(pathname);
  if (!m || !SLUG.test(m[1]!)) return undefined;
  return { app: m[1]!, ...(m[2] ? { file: m[2] as "did.json" | "updates.json" } : {}) };
}

/** The name and app a DID on alto.town names; undefined for any other DID. */
export function readTownDid(did: string): { name: string; app: string } | undefined {
  const m = /^did:web:([^:.]+)\.alto\.town:apps:([^:]+)$/.exec(did);
  return m && isTownName(m[1]!) && SLUG.test(m[2]!) ? { name: m[1]!, app: m[2]! } : undefined;
}
