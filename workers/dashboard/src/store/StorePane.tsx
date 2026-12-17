import { useEffect, useState } from "react";
import { AppList, AppsSkeleton, type AppsItem } from "../components/HomeSheets";
import { SkeletonReveal } from "../components/SkeletonReveal";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { loadCatalog, type CatalogApp } from "../lib/catalog";
import { getSalt } from "../lib/origins";
import { setTabInfo } from "../lib/tabs";
import { BUILTIN_APPS } from "../lib/tab-ids";
import { useOpenApp } from "../lib/use-open-app";

/**
 * The built-in App Store, an app of the shell's own in a tab (/apps/store), for the store's members
 * (workers/dashboard/store.ts): the store's apps, each with a check once it is in your apps and a plus until then. One
 * opens its copy here, and is added first when there is none (useOpenApp's storeList).
 */
export function StorePane({ id, active, side }: { id: string; active: boolean; side?: boolean }) {
  /** The store's catalog, or why it didn't load; a count that reads it again. */
  const [catalog, setCatalog] = useState<CatalogApp[] | Error>();
  const [reread, setReread] = useState(0);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [error, setError] = useState<string | null>(null);
  const { opening, storeList } = useOpenApp((e) => setError(e instanceof Error ? e.message : String(e)));

  useEffect(() => setTabInfo(id, { ...BUILTIN_APPS.store, title: "App Store\nApps to add to your home screen" }), [id]);

  useEffect(() => {
    let stale = false;
    void loadCatalog().then(
      (list) => !stale && setCatalog(list),
      (e: Error) => !stale && setCatalog(e),
    );
    return () => {
      stale = true;
    };
  }, [reread]);

  // Recover this install's salt while the person browses. Only an open contacts an app's origin.
  useEffect(() => {
    if (active && Array.isArray(catalog) && catalog.length && navigator.onLine) void getSalt().catch(() => {});
  }, [active, catalog]);

  useEffect(() => {
    let stale = false;
    const refresh = () => void listApps().then((list) => !stale && setApps(list), () => {});
    refresh();
    const off = onAppsChanged(refresh);
    return () => {
      stale = true;
      off();
    };
  }, []);

  const listed = storeList(Array.isArray(catalog) ? catalog : [], apps, "");
  const items: AppsItem[] = listed.items.map(({ app: c, added, description, open }) => ({
    key: c.id,
    appKey: c.id,
    name: c.name,
    icon: c.icon,
    status: opening.includes(c.id) ? "Opening…" : undefined,
    added,
    description,
    open,
  }));

  return (
    <div className={`app-pane store-pane${active ? " active" : ""}${side ? " side" : ""}`} data-app-id={id} inert={!active}>
      <div className="store">
        <h1>App Store</h1>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {catalog instanceof Error ? (
          <p className="store-empty" role="alert">
            {catalog.message}{" "}
            <button type="button" className="ghost" onClick={() => (setCatalog(undefined), setReread((n) => n + 1))}>
              Try again
            </button>
          </p>
        ) : (
          <SkeletonReveal loading={!catalog} skeleton={<AppsSkeleton view="list" />}>
            {catalog && (items.length ? <AppList items={items} label="App Store" /> : <p className="store-empty">{listed.empty}</p>)}
          </SkeletonReveal>
        )}
      </div>
    </div>
  );
}
