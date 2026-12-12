import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { listApps, onAppsChanged, type AppSummary } from "../lib/apps";
import { loadCatalog, storeApp, type CatalogApp } from "../lib/catalog";
import { openApp } from "../lib/files";
import { getSalt } from "../lib/origins";
import { prioritizeApp } from "../lib/pwa";
import { markOpenStart } from "../lib/sandbox";
import { startStoreBoot } from "../lib/store-boot";
import { setTabInfo } from "../lib/tabs";
import { drawNextWindow } from "../canvas/Launcher";
import { isStartId } from "../terminal/bridge";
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
export function StorePane({ id, active, windowed, side }: { id: string; active: boolean; windowed?: boolean; side?: boolean }) {
  const [catalog, setCatalog] = useState<CatalogApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const navigate = useNavigate();

  useEffect(() => {
    setTabInfo(id, {
      name: "App Store",
      icon: "/icons/store.svg",
      appKey: "store",
      origin: location.origin,
      publisher: "appOS",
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
    if (!here) prioritizeApp(true);
    const cancelBoot = !here ? startStoreBoot(c.id) : undefined;
    setBusy((b) => ({ ...b, [c.id]: true }));
    setFailed((f) => omit(f, c.id));
    try {
      const app = here ?? (await storeApp(c));
      const id = await openApp(app.id);
      // A file picker is drawn by the dashboard. No sandbox will signal that it is visible.
      if (!here && (!id || isStartId(id))) prioritizeApp(false);
      if (!id || app.bundleId !== c.id) cancelBoot?.();
      markOpenStart(started);
      // On the canvas, the window opens where it is drawn.
      drawNextWindow();
      // Several files: Home lists them.
      navigate(id ? `/apps/${id}` : "/");
    } catch (e) {
      if (!here) prioritizeApp(false);
      cancelBoot?.();
      setFailed((f) => ({ ...f, [c.id]: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy((b) => omit(b, c.id));
    }
  }

  return (
    <div
      className={`app-pane store-pane${active ? " active" : ""}${windowed ? " windowed" : ""}${side ? " side" : ""}`}
      data-app-id={id}
      inert={!active && !windowed}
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
