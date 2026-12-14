import { Check, Ellipsis, Plus } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { AppIcon } from "../components/AppIcon";
import { useSheet } from "../components/HomeSheets";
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

/** App info for an app in the store: what the catalog says about it, in Home's App info dialog. */
function StoreInfo({ app, here, onOpen, onClose }: { app: CatalogApp; here: boolean; onOpen: () => void; onClose: () => void }) {
  const sheet = useSheet(onClose);
  return (
    <dialog {...sheet} className="app-info" aria-labelledby="store-info-title">
      <div className="app-info-head">
        <AppIcon name={app.name} icon={app.icon} appKey={app.id} />
        <div>
          <h2 id="store-info-title">{app.name}</h2>
          <p className="app-publisher">{app.publisher}</p>
        </div>
      </div>
      <p className="store-info-desc">{app.description}</p>
      <dl>
        <dt>Source</dt>
        <dd>{here ? "App Store, in your apps" : "App Store, not in your apps yet"}</dd>
        <dt>{app.id.startsWith("did:") ? "DID" : "ID"}</dt>
        <dd>
          <code>{app.id}</code>
        </dd>
      </dl>
      <form method="dialog" className="app-info-actions">
        <button className="ghost">Done</button>
        <button type="button" onClick={() => (sheet.ref.current?.close(), onOpen())}>
          {here ? "Open" : "Add"}
        </button>
      </form>
    </dialog>
  );
}

/**
 * The built-in App Store: the apps in public/apps/catalog.json, in rows of two. A row ends in one icon button, a plus
 * to add the app or a check when you have it, with a menu beside it. Adding opens the app at once, served by the
 * store's host: nothing is downloaded, and it joins your apps, signed, verified and following its update feed like any
 * app (catalog.ts storeApp). Its sandbox keeps what it checked, so it opens offline from then on. An app already here
 * opens as Apps opens it.
 */
export function StorePane({ id, active, side }: { id: string; active: boolean; side?: boolean }) {
  const [catalog, setCatalog] = useState<CatalogApp[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apps, setApps] = useState<AppSummary[]>([]);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const navigate = useNavigate();
  // The app whose menu is open: one at a time, shut by a click elsewhere or Escape.
  const [menu, setMenu] = useState<string | null>(null);
  // The app whose App info is open.
  const [info, setInfo] = useState<CatalogApp | null>(null);
  useEffect(() => {
    if (!menu) return;
    const shut = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest?.(".store-actions")) setMenu(null);
    };
    window.addEventListener("pointerdown", shut);
    window.addEventListener("keydown", shut);
    return () => {
      window.removeEventListener("pointerdown", shut);
      window.removeEventListener("keydown", shut);
    };
  }, [menu]);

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
                    {/* Who made it is in the row's menu; here it is for a screen reader. */}
                    <span className="store-meta visually-hidden">
                      {c.publisher}
                      {here && " · In your apps"}
                    </span>
                    {failed[c.id] && (
                      <span className="store-fail" role="alert">
                        {failed[c.id]}
                      </span>
                    )}
                  </div>
                  <span className="store-actions" data-open={menu === c.id || undefined}>
                    <button
                      type="button"
                      className="ghost store-more"
                      aria-label={`More for ${c.name}`}
                      aria-haspopup="menu"
                      aria-expanded={menu === c.id}
                      onClick={() => setMenu(menu === c.id ? null : c.id)}
                    >
                      <Ellipsis size={16} strokeWidth={1.5} aria-hidden />
                    </button>
                    {menu === c.id && (
                      <div className="menu store-menu" role="menu" aria-label={c.name}>
                        <p title={c.id}>
                          {c.publisher}
                          {here && " · In your apps"}
                        </p>
                        <button role="menuitem" onClick={() => (setMenu(null), void open(c, here))}>
                          {here ? "Open" : "Add to your apps"}
                        </button>
                        <button role="menuitem" onClick={() => (setMenu(null), setInfo(c))}>
                          App info
                        </button>
                        <button role="menuitem" onClick={() => (setMenu(null), void navigator.clipboard?.writeText(c.id))}>
                          Copy app ID
                        </button>
                      </div>
                    )}
                    {/* A plus adds an app you don't have yet (it opens at once and joins your apps); a check is one you have, and opens it. */}
                    <button
                      className="ghost store-get"
                      aria-label={`Open ${c.name}`}
                      title={here ? "In your apps. Open" : "Add"}
                      disabled={opening}
                      onClick={() => void open(c, here)}
                    >
                      {here ? <Check size={18} strokeWidth={1.5} aria-hidden /> : <Plus size={18} strokeWidth={1.5} aria-hidden />}
                    </button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {info &&
          (() => {
            const here = apps.find((a) => a.bundleId === info.id);
            return <StoreInfo app={info} here={!!here} onOpen={() => void open(info, here)} onClose={() => setInfo(null)} />;
          })()}
      </div>
    </div>
  );
}
