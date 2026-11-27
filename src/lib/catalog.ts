// The App Store's catalog: apps published for appOS, as a static file the
// dashboard serves (public/apps/catalog.json). Adding one puts its launcher
// on Home through the normal install path (installFromUrl), so it arrives
// signed, verified against its DID, and follows its manifest's update feed.
//
// Only assistant-ui accounts (an @assistant-ui.com email, or accounts staff;
// organization membership doesn't count) see the store: the hosted
// dashboard's worker answers the catalog with 401 signed out and 403 to
// anyone else (dashboard/store.ts), and Home shows the store only while the
// catalog loads (useStoreAccess).

import { useEffect, useState } from "react";
import { useAccount } from "./cloud";
import { parseDid } from "./swbn/identity";
import { EXTENSION_RE } from "./swbn/manifest";

export const CATALOG_URL = "/apps/catalog.json";

export interface CatalogApp {
  /** The app's DID: what an installed copy's bundleId must equal. */
  id: string;
  name: string;
  /** One line. */
  description: string;
  /** Absolute URL. */
  icon?: string;
  publisher: string;
  /** The stable update feed (updates.json), absolute. */
  feed?: string;
  /** The newest signed bundle (.swbn), absolute. */
  bundle: string;
  /**
   * Its manifest's appos.extension, for an app whose CLI is served at its files' addresses: the address's extension
   * picks the app there (dashboard/cli.ts, docs/cli.md).
   */
  extension?: string;
}

const MAX_APPS = 200;
const str = (v: unknown, max = 200): string | undefined =>
  typeof v === "string" && v.trim() && v.length <= max ? v.trim() : undefined;

function url(v: unknown, base: string): string | undefined {
  const s = str(v, 2000);
  if (!s) return undefined;
  try {
    const u = new URL(s, base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : undefined;
  } catch {
    return undefined;
  }
}

/**
 * `{ "apps": [...] }`, with URLs relative to `base` (the catalog's URL).
 * Entries without a valid DID, a name or a bundle, or with a DID listed
 * twice, are skipped; a file that isn't a catalog throws.
 */
export function parseCatalog(json: unknown, base: string): CatalogApp[] {
  const apps = (json as { apps?: unknown } | null)?.apps;
  if (!json || typeof json !== "object" || !Array.isArray(apps)) throw new Error('The catalog is not { "apps": [...] }.');
  const out: CatalogApp[] = [];
  const seen = new Set<string>();
  for (const raw of apps.slice(0, MAX_APPS) as unknown[]) {
    if (!raw || typeof raw !== "object") continue;
    const e = raw as Record<string, unknown>;
    const id = str(e.id, 500);
    const name = str(e.name, 60);
    const bundle = url(e.bundle, base);
    if (!id || !name || !bundle || seen.has(id) || !parseDid(id)) continue;
    seen.add(id);
    const icon = url(e.icon, base);
    const feed = url(e.feed, base);
    const extension = typeof e.extension === "string" && EXTENSION_RE.test(e.extension) ? e.extension : undefined;
    out.push({
      id,
      name,
      description: str(e.description) ?? "",
      ...(icon ? { icon } : {}),
      publisher: str(e.publisher, 100) ?? id,
      ...(feed ? { feed } : {}),
      bundle,
      ...(extension ? { extension } : {}),
    });
  }
  return out;
}

export async function loadCatalog(href = CATALOG_URL): Promise<CatalogApp[]> {
  const abs = new URL(href, location.href).href;
  const res = await fetch(abs, { cache: "no-cache", credentials: "same-origin" });
  if (res.status === 401) throw new Error("Sign in to appOS Cloud with your assistant-ui account to see the App Store.");
  if (res.status === 403) throw new Error("The App Store is for assistant-ui accounts (an @assistant-ui.com email).");
  if (!res.ok) throw new Error(`Could not load the App Store (${res.status}).`);
  return parseCatalog(await res.json(), abs);
}

let access: { key: string; open: Promise<boolean> } | undefined;

/** Whether this person may open the App Store: the catalog loads. Checked once per sign-in state. */
export function storeAccess(key: string): Promise<boolean> {
  if (access?.key !== key) {
    const open = fetch(new URL(CATALOG_URL, location.href), { cache: "no-cache", credentials: "same-origin" }).then(
      (res) => res.ok,
      () => false,
    );
    access = { key, open };
  }
  return access.open;
}

/** Home's App Store icon: shown once the catalog loads, so signed out or outside the organization it stays hidden. */
export function useStoreAccess(): boolean {
  const account = useAccount();
  const key = account.status === "signed-in" ? `in:${account.user.id}` : account.status;
  const [open, setOpen] = useState<{ key: string; open: boolean } | null>(null);
  useEffect(() => {
    if (key === "loading") return;
    let stale = false;
    void storeAccess(key).then((ok) => !stale && setOpen({ key, open: ok }));
    return () => {
      stale = true;
    };
  }, [key]);
  return open?.key === key && open.open;
}
