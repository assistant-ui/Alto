// AI Gateway's page: the person's provider keys (each shown only by its last four), and which apps called through it.
// The keys and the counts are the home file's (backend/src/index.ts), over RPC; the page never holds a key after Save.
// Becoming the person's AI gateway is appOS's choice, in its Settings under Roles: the page only says so. Drawn with
// appos-ui: quiet, no spinners, nothing moves.
import "./styles.css";
import { appos, CloudError, type LiveWorker } from "@assistant-ui/appos";
import { Button, confirm, Input } from "appos-ui";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { SavedKey, Usage } from "../backend/src/index";
import { PROVIDERS, type Provider } from "../backend/src/providers";

const errorText = (e: unknown) => (e instanceof CloudError || e instanceof Error ? e.message : String(e));

/** An app as the usage list names it: a did:web app by its last part, anything else shortened. */
function appLabel(app: string): string {
  if (app.startsWith("did:web:")) return app.split(":").pop() ?? app;
  return app.length > 32 ? `${app.slice(0, 20)}…${app.slice(-6)}` : app;
}

function KeyRow({ provider, saved, onChange }: { provider: Provider; saved?: SavedKey; onChange: (work: () => Promise<SavedKey[]>) => Promise<boolean> }) {
  const [draft, setDraft] = useState("");
  const { name, placeholder } = PROVIDERS[provider];
  const save = (e: FormEvent) => {
    e.preventDefault();
    const key = draft.trim();
    if (key) void onChange(() => worker!.call<SavedKey[]>("setKey", provider, key)).then((ok) => ok && setDraft(""));
  };
  return (
    <form aria-label={`${name} key`} className="flex items-center gap-2 border-b py-2.5" onSubmit={save}>
      <span className="w-24 shrink-0">{name}</span>
      {saved ? (
        <>
          <code className="flex-1 text-meta text-muted-foreground">{saved.hint}</code>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={async () =>
              (await confirm({ title: `Remove the ${name} key?`, text: "Apps using it stop working until you add one.", action: "Remove" })) &&
              void onChange(() => worker!.call<SavedKey[]>("removeKey", provider))
            }
          >
            Remove
          </Button>
        </>
      ) : (
        <>
          <Input type="password" autoComplete="off" spellCheck={false} aria-label={`${name} API key`} placeholder={placeholder} value={draft} className="h-control flex-1" onChange={(e) => setDraft(e.target.value)} />
          <Button type="submit" variant="secondary" disabled={!draft.trim()}>
            Save
          </Button>
        </>
      )}
    </form>
  );
}

let worker: LiveWorker | undefined;

function Gateway() {
  const [keys, setKeys] = useState<SavedKey[]>();
  const [usage, setUsage] = useState<Usage[]>([]);
  const [problem, setProblem] = useState<string>();
  const load = useCallback(async () => {
    try {
      const [k, u] = await Promise.all([worker!.call<SavedKey[]>("keys"), worker!.call<Usage[]>("usage")]);
      setKeys(k);
      setUsage(u);
      setProblem(undefined);
    } catch (e) {
      setProblem(errorText(e));
    }
  }, []);
  useEffect(() => void load(), [load]);
  const change = async (work: () => Promise<SavedKey[]>) => {
    try {
      setKeys(await work());
      setProblem(undefined);
      return true;
    } catch (e) {
      setProblem(errorText(e));
      return false;
    }
  };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <p className="py-3 text-muted-foreground">
        Your keys stay in this app. To have it serve your apps' AI calls, open appOS Settings and pick AI Gateway under Roles. Apps never see a key. A call
        for a provider you have no key for goes to the first provider below that has one, on its default model.
      </p>
      {(Object.keys(PROVIDERS) as Provider[]).map((p) => (
        <KeyRow key={p} provider={p} saved={keys?.find((k) => k.provider === p)} onChange={change} />
      ))}
      {problem && <p className="py-2 text-meta text-destructive">{problem}</p>}
      <h2 className="pt-6 pb-2 text-title">Calls, last 30 days</h2>
      {usage.length === 0 ? (
        <p className="py-2 text-muted-foreground">No app has called through AI Gateway yet.</p>
      ) : (
        usage.map((u) => (
          <div key={`${u.day} ${u.app}`} className="flex items-baseline gap-2 border-b py-2 text-meta">
            <span className="w-24 shrink-0 text-muted-foreground">{u.day === today ? "Today" : u.day}</span>
            <span className="min-w-0 flex-1 truncate" title={u.app}>
              {appLabel(u.app)}
            </span>
            <span className="text-muted-foreground">
              {u.calls} call{u.calls === 1 ? "" : "s"}, {u.inputTokens.toLocaleString()} in, {u.outputTokens.toLocaleString()} out
            </span>
          </div>
        ))
      )}
    </>
  );
}

function Page({ problem }: { problem?: string }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title">AI Gateway</h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-8">{worker ? <Gateway /> : <p className="py-6 text-center text-muted-foreground">{problem}</p>}</main>
    </div>
  );
}

/** The person's home file. */
async function start(): Promise<{ problem?: string }> {
  let id: string | undefined;
  try {
    id = (await appos.liveFile())?.actor ?? (await appos.files.open({ kind: "Gateway" }))?.ids[0];
  } catch (e) {
    return { problem: `Open AI Gateway from appOS, signed in. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open AI Gateway from appOS's Home." };
  try {
    worker = await appos.liveWorkers.open(id);
    return {};
  } catch (e) {
    return { problem: errorText(e) };
  }
}

void start().then((shown) => createRoot(document.getElementById("root")!).render(<Page {...shown} />));
