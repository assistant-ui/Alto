// Mint's page: your own app store. Your apps, each one identity from its first deploy to production; every deploy with
// a link that opens it in Alto; promote one to production, roll back to the one before, unlist an app or relist it. The
// store is the cloud's (workers/cloud/mint.ts), reached through this app's LiveWorker (backend/src/index.ts); nothing is
// kept here. Deploys come from the mint CLI, whose line the page shows. Drawn with alto-ui: quiet, no spinners, nothing moves.
import "./styles.css";
import { alto, CloudError, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { confirm, copyText, Button, CommandLine, Input } from "alto-ui";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import type { Links, MintApp as App } from "../../../workers/cloud/mint";
import type { Deployment as Deployed, Promotion } from "../../../workers/cloud/mint-core";

// The cloud's answers (workers/cloud/mint.ts).
type Deployment = Deployed & { links: Links };
/** `catalog`: its page on alto.town, or the catalog of a store from before. */
type Store = { slug: string; created: number; catalog: string };

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));
const when = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

function useMint(worker: LiveWorker) {
  return useCallback(<T,>(op: string, input: Record<string, unknown> = {}) => worker.call<T>("mint", op, input), [worker]);
}

function Copy({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() =>
        void copyText(text).then(
          () => {
            setDone(true);
            setTimeout(() => setDone(false), 1500);
          },
          () => {},
        )
      }
    >
      {done ? "Copied" : label}
    </Button>
  );
}

function OpenLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="text-meta underline underline-offset-2" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

function CreateStore({ worker, onMade }: { worker: LiveWorker; onMade: () => void }) {
  const mint = useMint(worker);
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string>();
  async function make(e: FormEvent) {
    e.preventDefault();
    try {
      await mint("create-store", { store: name.trim() });
      onMade();
    } catch (err) {
      setProblem(errorText(err));
    }
  }
  return (
    <section className="py-6">
      <h2 className="text-title">Make your store</h2>
      <p className="pt-1 text-muted-foreground">
        Your store holds your apps. Its name is your Alto handle, and the apps you put in production are at that name on alto.town, for anyone to see. A name other than your handle changes your handle, at most once in 30 days.
      </p>
      <form aria-label="Make your store" className="flex items-center gap-1 pt-3" onSubmit={make}>
        <Input aria-label="Store name" placeholder="acme" value={name} className="h-control flex-1" onChange={(e) => setName(e.target.value)} />
        <Button type="submit" variant="secondary" disabled={!name.trim()}>
          Make it
        </Button>
      </form>
      {problem && <p className="pt-2 text-meta text-destructive">{problem}</p>}
    </section>
  );
}

function Deploy({ store, line }: { store?: string; line?: string }) {
  return (
    <section className="py-4">
      <h2 className="text-title">Deploy from your terminal</h2>
      <p className="pt-1 pb-2 text-muted-foreground">
        Sign in with the line below, then run mint deploy in your built app's folder (or pass a .wbn). Mint signs it as your app, and every deploy gets its own link.
        {store ? "" : " The first deploy can name your store, too: --store <name>."}
      </p>
      {line ? <CommandLine line={line} /> : <p className="text-muted-foreground">The install command shows here once Mint is published.</p>}
    </section>
  );
}

function AppRow({ app, onOpen }: { app: App; onOpen: () => void }) {
  const p = app.production;
  return (
    <article className="flex items-baseline gap-3 border-b py-3">
      <button type="button" className="min-w-0 flex-1 text-left" onClick={onOpen}>
        <p className="font-medium">{app.name}</p>
        <p className="text-meta text-muted-foreground">
          {app.slug} · {p ? `production ${p.version} (${p.build})` : "not in production yet"} · {app.deployments} {app.deployments === 1 ? "deploy" : "deploys"}
          {app.unlisted ? " · unlisted" : ""}
        </p>
      </button>
      {p && <OpenLink href={p.links.open}>Open</OpenLink>}
      <Button variant="ghost" size="sm" onClick={onOpen}>
        Deploys
      </Button>
    </article>
  );
}

function AppDetail({ worker, slug, onBack }: { worker: LiveWorker; slug: string; onBack: () => void }) {
  const mint = useMint(worker);
  const [data, setData] = useState<{ app: App; deployments: Deployment[]; promotions: Promotion[] }>();
  const [problem, setProblem] = useState<string>();
  // A read started before an action's own can answer after it: only the newest read is shown.
  const reads = useRef(0);
  // What's running now (a deployment's id, "rollback" or "list"): every action waits for it, so a second press can't
  // send another one.
  const [busy, setBusy] = useState<string>();
  const load = useCallback(() => {
    const n = ++reads.current;
    return mint<{ app: App; deployments: Deployment[]; promotions: Promotion[] }>("app", { app: slug }).then(
      (d) => void (n === reads.current && setData(d)),
      (e) => void (n === reads.current && setProblem(errorText(e))),
    );
  }, [mint, slug]);
  useEffect(() => void load(), [load]);

  /** Runs `op`; `key` is the button that shows it's on its way. */
  async function run(key: string, op: string, input: Record<string, unknown>) {
    setBusy(key);
    try {
      await mint(op, input);
      setProblem(undefined);
      await load();
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setBusy(undefined);
    }
  }

  /** Puts `target` in production once they say so. */
  async function goLive(key: string, target: string, action: string, op: string, input: Record<string, unknown>) {
    if (await confirm({ title: `Put ${target} in production for everyone?`, text: `Everyone who has ${data?.app.name ?? slug} gets it on their next update check.`, action })) await run(key, op, input);
  }

  const production = data?.app.production?.id;
  const builds = new Map(data?.deployments.map((d) => [d.id, d.build]));
  const named = (d: Pick<Deployment, "version" | "build">) => `${d.version} (${d.build})`;
  // Roll back's target, as the cloud picks it (workers/cloud/mint.ts, "rollback"): the newest build production listed
  // before the current one.
  const before = data?.promotions.find((p) => p.deployment !== data.promotions[0]?.deployment);
  const beforeDeployment = before && data?.deployments.find((d) => d.id === before.deployment);
  return (
    <section className="py-2">
      <div className="flex items-center gap-2 py-2">
        <Button variant="ghost" size="sm" onClick={onBack}>
          All apps
        </Button>
        <h2 className="text-title flex-1">{data?.app.name ?? slug}</h2>
        {before && (
          <Button
            variant="secondary"
            size="sm"
            disabled={!!busy}
            onClick={() => void goLive("rollback", beforeDeployment ? named(beforeDeployment) : `build ${before.build}`, "Roll back", "rollback", { app: slug })}
          >
            {busy === "rollback" ? "Rolling back…" : "Roll back"}
          </Button>
        )}
        {data && (
          <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => void run("list", data.app.unlisted ? "relist" : "unlist", { app: slug })}>
            {data.app.unlisted ? "Relist" : "Unlist"}
          </Button>
        )}
      </div>
      {data && (
        <p className="pb-2 text-meta text-muted-foreground [overflow-wrap:anywhere]">
          {data.app.did}
          {data.app.description ? ` · ${data.app.description}` : ""}
        </p>
      )}
      {data?.app.unlisted && (
        <p className="pb-2 text-meta text-muted-foreground">
          Unlisted since {when(data.app.unlisted)}: your catalog doesn't offer it and its feed lists nothing. Installed copies keep the build they run.
        </p>
      )}
      {problem && <p className="pb-2 text-meta text-destructive">{problem}</p>}
      {data?.deployments.map((d) => (
        <article key={d.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b py-2.5" aria-label={`Build ${d.build}`}>
          <div className="min-w-0 flex-1">
            <p>
              <span className="font-medium">{named(d)}</span>
              {d.id === production && <span className="ml-2 rounded bg-secondary px-1.5 py-0.5 text-meta">Production</span>}
            </p>
            <p className="text-meta text-muted-foreground">
              {when(d.created)}
              {d.rollbackOf ? ` · rollback to build ${builds.get(d.rollbackOf) ?? "?"}` : ""}
              {d.note ? ` · ${d.note}` : ""}
            </p>
          </div>
          <OpenLink href={d.links.open}>Open</OpenLink>
          <Copy text={d.links.open} label="Copy link" />
          {d.id !== production && (
            <Button variant="secondary" size="sm" disabled={!!busy} onClick={() => void goLive(d.id, named(d), "Promote", "promote", { app: slug, deployment: d.id })}>
              {busy === d.id ? "Promoting…" : "Promote"}
            </Button>
          )}
        </article>
      ))}
      {data && data.app.deployments > data.deployments.length && (
        <p className="pt-2 text-meta text-muted-foreground">
          Only the newest 100 of {data.app.deployments} deploys show here{data.deployments.length > 100 ? ", with production after them" : ""}.
        </p>
      )}
      {data && (
        <p className="pt-4 text-meta text-muted-foreground">
          Everyone who has {data.app.name} gets production on their next update check. A link opens that one build; anyone with it can open it. Promoting an
          older build rolls back: Mint signs its contents again as a new build, since Alto never goes down a build. Unlisting takes it off your catalog
          and empties its feed, so nobody new gets it; its identity stays, and relisting offers production again.
        </p>
      )}
    </section>
  );
}

function Home({ worker }: { worker: LiveWorker }) {
  const mint = useMint(worker);
  const [store, setStore] = useState<Store | null>();
  const [apps, setApps] = useState<App[]>();
  const [open, setOpen] = useState<string>();
  const [line, setLine] = useState<string>();
  const [problem, setProblem] = useState<string>();

  const load = useCallback(async () => {
    try {
      const s = (await mint<{ store: Store | null }>("store")).store;
      setStore(s);
      setApps(s ? (await mint<{ apps: App[] }>("apps")).apps : []);
    } catch (e) {
      setProblem(errorText(e));
    }
  }, [mint]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    void alto.cliLine("mint", ["login"]).then(setLine, () => undefined);
  }, []);

  if (problem) return <p className="py-6 text-center text-muted-foreground">{problem}</p>;
  if (store === undefined) return null;
  if (store === null)
    return (
      <>
        <CreateStore worker={worker} onMade={() => void load()} />
        <Deploy line={line} />
      </>
    );
  if (open) return <AppDetail worker={worker} slug={open} onBack={() => (setOpen(undefined), void load())} />;
  return (
    <>
      <section className="py-3">
        <p className="text-muted-foreground">
          Store <span className="font-medium text-foreground">{store.slug}</span> · <OpenLink href={store.catalog}>what it offers</OpenLink>
        </p>
      </section>
      {apps?.map((a) => <AppRow key={a.slug} app={a} onOpen={() => setOpen(a.slug)} />)}
      {apps && !apps.length && <p className="py-6 text-center text-muted-foreground">No apps yet. Deploy one from your terminal.</p>}
      <Deploy store={store.slug} line={line} />
    </>
  );
}

function Page({ worker, problem }: { worker?: LiveWorker; problem?: string }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter">{worker ? <Home worker={worker} /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The file Alto opened the app on, or the person's home file. */
async function start(): Promise<{ worker?: LiveWorker; problem?: string }> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Mint" }))?.ids[0];
  } catch (e) {
    return { problem: `Open this app from Alto. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open this app from Alto's Home." };
  try {
    return { worker: await alto.liveWorkers.open(id) };
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
