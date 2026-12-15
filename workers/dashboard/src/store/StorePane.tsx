import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { loadCatalog, storeApp, type CatalogApp } from "../lib/catalog";
import { openApp } from "../lib/files";
import { loadingSeed } from "../lib/hosted";
import { getSalt } from "../lib/origins";
import { prioritizeApp } from "../lib/pwa";
import { markOpenStart } from "../lib/sandbox";
import { startStoreBoot } from "../lib/store-boot";
import { setTabInfo } from "../lib/tabs";
import { BUILTIN_APPS, isStartId } from "../lib/tab-ids";
import "./store.css";


function omit<T>(o: Record<string, T>, key: string): Record<string, T> {
  const next = { ...o };
  delete next[key];
  return next;
}


/**
 * The built-in App Store: the apps in public/apps/catalog.json. Open opens one
 * at once, served by the store's host: nothing is downloaded, and it joins
 * your apps, signed, verified and following its update feed like any app
 * (catalog.ts storeApp). Its sandbox keeps what it checked, so it opens
 * offline from then on. An app already here opens as Apps opens it.
 */
export function StorePane({ id, active, side }: { id: string; active: boolean; side?: boolean }) {
  const [catalog, setCatalog] = useState<CatalogApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const navigate = useNavigate();

  useEffect(() => {
    setTabInfo(id, {
      ...BUILTIN_APPS.store,
      title: "App Store\nApps for appOS",
    });
  }, [id]);

  const load = useCallback(() => {
    loadCatalog().then(setCatalog, (e: Error) => setError(e.message));
  }, []);
  useEffect(load, [load]);

  // Recover this install's salt while the person browses. Only Open contacts an app's origin.
  useEffect(() => {
    if (active && catalog?.length && navigator.onLine) void getSalt().catch(() => {});
  }, [active, catalog]);

  useEffect(() => {
    let stale = false;
    const refresh = () =>
      void listApps().then((list) => {
        if (!stale) setApps(list);
      });
    refresh();
    const offApps = onAppsChanged(refresh);
    return () => {
      stale = true;
      offApps();
    };
  }, []);

  async function open(c: CatalogApp, here: AppSummary | undefined) {
    const started = performance.now();
    const resume = !here ? prioritizeApp(c.id) : undefined;
    const cancelBoot = !here ? startStoreBoot(c.id) : undefined;
    setBusy((b) => ({ ...b, [c.id]: true }));
    setFailed((f) => omit(f, c.id));
    try {
      const app = here ?? (await storeApp(c));
      const id = await openApp(app.id);
      // The picker may stay open. Give an immediate file open priority until it appears, or up to
      // one second after its startup bytes arrive, then let the worker finish caching offline files.
      if (resume && isStartId(id)) {
        const loading = loadingSeed(app.bundleHash);
        if (loading) void loading.then(() => setTimeout(resume, 1000));
        else resume();
      }
      if (app.bundleId !== c.id) cancelBoot?.();
      markOpenStart(started);
      navigate(`/apps/${id}`);
    } catch (e) {
      resume?.();
      cancelBoot?.();
      setFailed((f) => ({ ...f, [c.id]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy((b) => omit(b, c.id));
    }
  }

  return (
    <div
      className={`app-pane store-pane${active ? " active" : ""}${side ? " side" : ""}`}
      data-app-id={id}
      inert={!active}
    >
      <div className="store">
        <h1>App Store</h1>
        {error ? (
          <div className="store-error" role="alert">
            <p>{error}</p>
            <button className="ghost" onClick={() => (setError(null), load())}>
              Try again
            </button>
          </div>
        ) : !catalog ? (
          <p className="store-empty" role="status">
            Loading…
          </p>
        ) : catalog.length === 0 ? (
          <p className="store-empty">No apps yet.</p>
        ) : (
          <ul className="store-list" aria-label="Apps">
            {catalog.map((c) => {
              const here = apps.find((a) => a.bundleId === c.id);
              const opening = !!busy[c.id];
              return (
                <li key={c.id} className="store-row" data-app={c.id}>
                  <AppIcon name={c.name} icon={c.icon} appKey={c.id} />
                  <div className="store-text">
                    <span className="store-name">{c.name}</span>
                    <span className="store-desc">{c.description}</span>
                    <span className="store-meta" title={c.id}>
                      {c.publisher}
                      {here && " · In your apps"}
                    </span>
                    {failed[c.id] && (
                      <span className="store-fail" role="alert">
                        {failed[c.id]}
                      </span>
                    )}
                  </div>
                  <button className="store-get primary" aria-label={`Open ${c.name}`} disabled={opening} onClick={() => void open(c, here)}>
                    {opening ? "Opening…" : "Open"}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
