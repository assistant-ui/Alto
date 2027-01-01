// AI Gateway's page: the person's provider keys, several each (each shown only by its last four), and which apps called through it.
// The keys and the counts are the home file's, over RPC; the page never holds a key after Save.
// Becoming the person's AI gateway is Alto's choice, in its Settings under Roles: the page only says so. Drawn with
// alto-ui: quiet, no spinners, nothing moves.
import "./styles.css";
import { alto, type LiveWorker } from "@alto-os/sdk";
import { AppName } from "alto-ui/app-name";
import { errorText } from "alto-ui/error-text";
import { ErrorLine } from "alto-ui/kit/error-line";
import { Button, confirm, Input } from "alto-ui";
import { Notice } from "alto-ui/kit/notice";
import { useSentWords } from "alto-ui/sent-words";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { openById, type Opened } from "../../shared/open-file";
import { showOpened } from "../../shared/show-app";
import type { SavedKey, Usage } from "../backend/src/index";
import { PROVIDERS, standIn, type Provider } from "../shared/providers";

/** An app as the usage list names it: a did:web app by its last part, anything else shortened. */
function appLabel(app: string): string {
  if (app.startsWith("did:web:")) return app.split(":").pop() ?? app;
  return app.length > 32 ? `${app.slice(0, 20)}…${app.slice(-6)}` : app;
}

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

/** What becomes of AI calls once one of `provider`'s keys is gone, as the backend's #pick has it. */
function afterRemoval(provider: Provider, keys: SavedKey[]): string {
  const { name } = PROVIDERS[provider];
  const left = keys.filter((k) => k.provider === provider).length - 1;
  if (left) return `AI calls go to your other ${name} ${left === 1 ? "key" : "keys"}.`;
  const others = new Set(keys.map((k) => k.provider).filter((p) => p !== provider));
  const next = standIn(others);
  if (!next) return "It's your only key. AI calls through AI Gateway stop working until you add one.";
  const to = PROVIDERS[next];
  // Until now it was also the first with a key, which takes the calls that name no provider or model.
  const first = standIn(new Set([...others, provider])) === provider;
  return `It's your only ${name} key. For apps that ask for ${name}, Alto asks you before ${to.name} answers instead, unless you allowed that app before.${first ? ` Calls that name no provider or model go to ${to.name} at once.` : ""} ${to.name} gets what those apps send, on ${to.model}, and charges you for it.`;
}

/** A provider's keys, each by its last four, and a field to add one. Calls stay on one until it rests. */
function ProviderKeys({ provider, keys, onChange }: { provider: Provider; /** Every provider's. */ keys: SavedKey[]; onChange: (work: () => Promise<SavedKey[]>) => Promise<boolean> }) {
  const [draft, setDraft] = useState("");
  const { field, sending } = useSentWords<HTMLInputElement>(draft, setDraft);
  const { name, placeholder } = PROVIDERS[provider];
  const saved = keys.filter((k) => k.provider === provider);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const key = draft.trim();
    if (!key) return;
    const taken = sending();
    void onChange(() => worker!.call<SavedKey[]>("setKey", provider, key)).then((ok) => (ok ? taken() : undefined));
  };
  return (
    <div className="border-b py-1.5">
      {saved.map((k, i) => (
        <div key={k.id} className="flex items-center gap-2 py-1">
          <span className="w-24 shrink-0">{i === 0 && name}</span>
          <code className="text-meta text-muted-foreground">{k.hint}</code>
          <span className="flex-1 text-meta text-muted-foreground">
            {k.rest && `${k.rest.why === "refused" ? "Refused" : "Limited"} by ${name}, resting until ${clock(k.rest.until)}`}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={async () =>
              (await confirm({
                title: `Remove the ${name} key ${k.hint}?`,
                text: afterRemoval(provider, keys),
                action: "Remove",
              })) && void onChange(() => worker!.call<SavedKey[]>("removeKey", k.id))
            }
          >
            Remove
          </Button>
        </div>
      ))}
      <form aria-label={`${name} key`} className="flex items-center gap-2 py-1" onSubmit={save}>
        <span className="w-24 shrink-0">{saved.length === 0 && name}</span>
        <Input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={saved.length ? `Another ${name} API key` : `${name} API key`}
          placeholder={saved.length ? `Another key (${placeholder})` : placeholder}
          {...field}
          className="h-control flex-1"
        />
        <Button type="submit" variant="secondary" disabled={!draft.trim()}>
          {saved.length ? "Add" : "Save"}
        </Button>
      </form>
    </div>
  );
}

let worker: LiveWorker | undefined;

function read<T>(reads: { current: number }, method: string, set: (answer: T) => void, say: (problem?: string) => void) {
  const n = ++reads.current;
  void worker!.call<T>(method).then((answer) => n === reads.current && (set(answer), say()), (e: unknown) => n === reads.current && say(errorText(e)));
}

function Gateway() {
  /** None until they are first read. */
  const [keys, setKeys] = useState<SavedKey[]>();
  /** None until the counts are first read. */
  const [counted, setCounted] = useState<Usage[]>();
  const usage = counted ?? [];
  /** Why a key wasn't saved or removed. */
  const [problem, setProblem] = useState<string>();
  /** Why the keys couldn't be read, until they are. */
  const [unread, setUnread] = useState<string>();
  /** Why the calls couldn't be read, until they are. */
  const [uncounted, setUncounted] = useState<string>();
  /** The latest read of each: an earlier one answering late is dropped. A save or removal answers with the keys or reads them again. */
  const keyReads = useRef(0);
  const usageReads = useRef(0);
  const load = useCallback(() => {
    read<SavedKey[]>(keyReads, "keys", (now) => (setKeys(now), setProblem(undefined)), setUnread);
    read(usageReads, "usage", setCounted, setUncounted);
  }, []);
  // Read again when the person comes back: calls meanwhile rest keys and wake them.
  useEffect(() => {
    load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [load]);
  const change = async (work: () => Promise<SavedKey[]>) => {
    try {
      setKeys(await work());
      keyReads.current++;
      setProblem(undefined);
      setUnread(undefined);
      return true;
    } catch (e) {
      setProblem(errorText(e));
      // The change may have reached the file even if its answer never came back.
      read(keyReads, "keys", setKeys, setUnread);
      return false;
    }
  };
  const again = { label: "Try again", run: load };
  const today = new Date().toISOString().slice(0, 10);
  return (
    <>
      <p className="py-3 text-muted-foreground">
        Your keys stay in this app. To have it serve your apps' AI calls, open Alto Settings and pick AI Gateway under Roles. Apps never see a key. A call
        that names no provider or model goes to the first one below that has a key, on its default model. When an app asks for a provider you have no key
        for, or for a model AI Gateway can't match to a provider, Alto asks you before that first one answers instead. Change your answer in Alto Settings, under App permissions. With several keys for a provider, calls
        stay on one, and move to the next when it is refused or rate limited.
      </p>
      {keys && (Object.keys(PROVIDERS) as Provider[]).map((p) => (
        <ProviderKeys key={p} provider={p} keys={keys} onChange={change} />
      ))}
      {unread && <Notice tone="problem" title="Couldn't read your keys" action={again}>{unread}</Notice>}
      {problem && <ErrorLine className="py-2 text-meta">{problem}</ErrorLine>}
      <h2 className="pt-6 pb-2 text-title">Calls, last 30 days</h2>
      {uncounted && <Notice tone="problem" title="Couldn't read the calls" action={again}>{uncounted}</Notice>}
      {usage.length > 0 && <p className="pb-2 text-meta text-muted-foreground">Each day starts at midnight UTC, {clock(Date.parse(today))} here.</p>}
      {usage.length === 0 ? (
        counted && <p className="py-2 text-muted-foreground">No app has called through AI Gateway yet.</p>
      ) : (
        usage.map((u) => (
          <div key={`${u.day} ${u.app}`} className="flex items-baseline gap-2 border-b py-2 text-meta">
            <span className="w-24 shrink-0 text-muted-foreground">{u.day === today ? "Today (UTC)" : u.day}</span>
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

function Page({ children }: { children: ReactNode }) {
  return (
    <div className="text-body">
      <header className="sticky top-0 z-10 flex h-bar items-center border-b bg-background px-gutter">
        <h1 className="text-title"><AppName /></h1>
      </header>
      <main className="mx-auto max-w-3xl px-gutter pb-8">{children}</main>
    </div>
  );
}

/** The person's home file. */
async function start(): Promise<Opened> {
  let id: string | undefined;
  try {
    id = (await alto.liveFile())?.actor ?? (await alto.files.open({ kind: "Gateway" }))?.ids[0];
  } catch (e) {
    return { problem: `Open AI Gateway from Alto, signed in. (${errorText(e)})` };
  }
  if (!id) return { problem: "Open AI Gateway from Alto's Home." };
  return openById(id);
}

showOpened(
  start(),
  (opened) => {
    worker = opened;
    return (
      <Page>
        <Gateway />
      </Page>
    );
  },
  (why) => (
    <Page>
      <div className="py-6 text-center text-muted-foreground">{why}</div>
    </Page>
  ),
  { Button, className: "mt-4" },
);
