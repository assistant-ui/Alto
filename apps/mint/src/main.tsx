// Mint's page: your own app store, in two tabs. Your apps: each with its builds under it, to put one live. Your store: what
// its visitors see. Deploys come from the mint CLI, whose lines "Add an app" shows. The store is the cloud's (MintStore),
// reached through this app's LiveWorker (backend/src/index.ts); only which tab and app were open is kept here. Drawn with
// the kit (alto-ui/kit).
import "./styles.css";
import { PlusSignIcon } from "@hugeicons/core-free-icons";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { useAppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { keep, kept } from "alto-ui/kept";
import { Bar, Icon, Notice, SkeletonReveal, Toasts, type Toast } from "alto-ui/kit";
import { Strip } from "alto-ui/kit/strip";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { showApp } from "../../shared/show-app";
import { Apps, AppsWaiting, type Say } from "./apps";
import { AddApp, MakeStore } from "./start";
import { askOf, type App, type Store } from "./store";
import { Storefront, StorefrontWaiting } from "./storefront";

type Tab = "apps" | "store";
const TABS: { id: Tab; name: string }[] = [
  { id: "apps", name: "Your apps" },
  { id: "store", name: "Your store" },
];

/** The page under its bar: the app's name, and its two pages once there is a store. */
function Page({ tab, onTab, onAdd, children }: { tab?: Tab; onTab?: (tab: Tab) => void; onAdd?: () => void; children: ReactNode }) {
  const name = useAppName();
  return (
    <>
      <main className="page" role={tab && "tabpanel"} aria-label={TABS.find((t) => t.id === tab)?.name}>
        {children}
      </main>
      <Bar
        left={
          <>
            <h1 className="pill is-words">
              <img src="/icon.svg" alt="" width={20} height={20} />
              <span>{name}</span>
            </h1>
            {tab && (
              <div className="pill tabs">
                <Strip named label={name} value={tab} onChange={(to) => onTab?.(to as Tab)} tabs={TABS.map(({ id, name }) => ({ id, fixed: true, body: <span>{name}</span> }))} />
              </div>
            )}
          </>
        }
        right={
          onAdd && (
            <div className="pill add">
              <button type="button" className="tb" aria-label="Add an app" onClick={onAdd}>
                <Icon name={PlusSignIcon} size={16} />
                <span>Add an app</span>
              </button>
            </div>
          )
        }
      />
    </>
  );
}

function Mint({ worker }: { worker: LiveWorker }) {
  const ask = useMemo(() => askOf(worker), [worker]);
  const [read, setRead] = useState<{ store: Store | null; apps: App[] }>();
  const [line, setLine] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [picked, setPicked] = useState(() => kept<string>("app"));
  const [tab, setTab] = useState(() => kept<Tab>("tab") ?? "apps");
  const [adding, setAdding] = useState(false);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const ids = useRef(0);
  const say = useCallback<Say>((toast) => setToasts((all) => [...all, { id: ++ids.current, ...toast }]), []);

  const reads = useRef(0);
  const load = useCallback(async () => {
    const n = ++reads.current;
    try {
      const { store } = await ask<{ store: Store | null }>("store");
      const apps = store ? (await ask<{ apps: App[] }>("apps")).apps : [];
      if (n !== reads.current) return;
      setRead({ store, apps });
      setProblem(undefined);
      keep("apps", apps.length);
    } catch (e) {
      if (n === reads.current) setProblem(errorText(e));
    }
  }, [ask]);
  // Read again when the person comes back: their terminal may have deployed meanwhile.
  useEffect(() => {
    void load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  useEffect(() => {
    void alto.cliLine("mint", ["login"]).then(setLine, () => undefined);
  }, []);

  /** "" once they closed the one that was open. */
  const pick = (slug: string) => (setPicked(slug), keep("app", slug));
  const go = (to: Tab) => (setTab(to), keep("tab", to));
  const add = () => setAdding(true);
  const shown = () => {
    if (!read) return null;
    const { store, apps } = read;
    if (!store) return <MakeStore ask={ask} onMade={load} />;
    if (tab === "store") return <Storefront store={store} apps={apps} />;
    if (!apps.length)
      return (
        <div className="alone">
          <p>No apps yet. Deploy one from your terminal.</p>
          <button type="button" className="solid-btn" onClick={add}>
            Add an app
          </button>
        </div>
      );
    const opened = picked === "" ? undefined : (apps.find((a) => a.slug === picked) ?? apps[0])?.slug;
    return <Apps ask={ask} apps={apps} opened={opened} onOpen={pick} onChanged={load} say={say} />;
  };
  return (
    <>
      <Page tab={read?.store === null ? undefined : tab} onTab={go} onAdd={read?.apps.length ? add : undefined}>
        {problem && (
          <Notice tone="problem" title="Couldn't read your store" action={{ label: "Try again", run: () => void load() }}>
            {problem}
          </Notice>
        )}
        {(read || !problem) && (
          <SkeletonReveal loading={!read} skeleton={tab === "store" ? <StorefrontWaiting /> : <AppsWaiting count={kept<number>("apps") || 3} />}>
            {shown()}
          </SkeletonReveal>
        )}
      </Page>
      <AddApp open={adding} onOpenChange={setAdding} line={line} />
      <Toasts toasts={toasts} onClose={(id) => setToasts((all) => all.filter((t) => t.id !== id))} />
    </>
  );
}

showApp(
  "Mint",
  undefined,
  (worker) => <Mint worker={worker} />,
  (why) => (
    <Page>
      <div className="alone">{why}</div>
    </Page>
  ),
);
