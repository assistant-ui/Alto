// The @assistant-ui/appos of a page that scripts/app-stub.mjs serves: the real one, with what would go through an appOS shell
// stood in for, since no shell is around the page. The backend is the stub server's /__appos, the file the page runs
// is the stub's LiveWorker, and the shell's chrome takes no room. Another app's page (appos.embed) or a file
// (appos.embedFile), what the page says is selected (appos.setSelection) and each backend call, by the way it would go
// (`calls`: "shell" for appOS's controls, "direct" for the app's own data: controlCall), are kept on window.apposStub,
// for a check to read, with `appos` itself for a check to call. A sign-in (liveWorker.oauth) takes
// the tab to the stub's own /dbcr/<DID>/start, as outside appOS. appOS's connections (appos.connections.fetch and list,
// appos.github) are the stub's platform.connections (app-stub.mjs), the LiveWorker's too: with none given, none is
// connected. What the shell gives the Files app (appos.files.all() and the rest) is app-stub-files.ts's small index.
// Anything else that asks the shell fails as it does outside appOS.
import { appos, backend, CloudError, LiveWorker, type Connection, type LiveFile, type Selection } from "../packages/appos/src/index.ts";
import { controlCall } from "../packages/appos/src/dbat.ts";
import "./app-stub-files.ts";

export * from "../packages/appos/src/index.ts";
export { default } from "../packages/appos/src/index.ts";

/**
 * Whether the app has a LiveWorker (app-stub.mjs defines it): its file is then the stub's LiveWorker, else a local one.
 * ?local=<id> opens the file of that id that was made on this device (as CodeStorage's v1 ones). As the shell does
 * signed in, it has moved to the stub's LiveWorker under its own id; ?signedout keeps it on the device. New
 * (appos.newLiveFile()) then opens the stub's LiveWorker as the new file.
 */
declare const __APPOS_STUB_ACTOR__: boolean;
const localId = new URLSearchParams(location.search).get("local");
const signedOut = new URLSearchParams(location.search).has("signedout");
const file: LiveFile = localId
  ? __APPOS_STUB_ACTOR__ && !signedOut
    ? { id: localId, kind: "cloud", primary: true, actor: "stub" }
    : { id: localId, kind: "local", primary: true }
  : __APPOS_STUB_ACTOR__
    ? { id: "stub", kind: "cloud", primary: true, actor: "stub" }
    : { id: "stub", kind: "local", primary: true };
const stub = {
  embeds: [] as ({ app: string; path: string } | { address: string })[],
  selection: null as Selection | null,
  calls: [] as { via: "shell" | "direct"; method: string; path: string; body?: string }[],
  appos,
  /** What the page asks the shell, offered here first (app-stub.mjs has @assistant-ui/appos's ask() do so): an answer, or undefined to ask the shell. */
  ask: (type: string, data: Record<string, unknown>): Promise<unknown> | undefined =>
    type === "appos:connections" && (data.op === "fetch" || data.op === "list") ? connection(data) : undefined,
};
Object.assign(window, { apposStub: stub });

// The stub's LiveWorker takes the page's requests as its owner (app-stub.mjs), so the page holds that role, as open() says.
// ?role=editor (or viewer) has the page see itself so instead, and its requests come as someone else's with that role:
// a file someone else shared with the person.
const role = new URLSearchParams(location.search).get("role");
const shared = role === "editor" || role === "viewer" ? role : undefined;

// Every call goes to the stub, with no broker to ask for a token; `via` says which way it would go under appOS.
backend.fetch = async (path: string | Request, init: RequestInit = {}) => {
  if (typeof path !== "string") throw new TypeError("The stub's backend.fetch takes a backend path.");
  const method = (init.method ?? "GET").toUpperCase();
  stub.calls.push({ via: controlCall(path, method) ? "shell" : "direct", method, path, ...(typeof init.body === "string" ? { body: init.body } : {}) });
  const headers = new Headers(init.headers);
  if (shared) {
    headers.set("x-appos-user", "guest");
    headers.set("x-appos-roles", shared);
  }
  return fetch(`/__appos${path}`, { ...init, headers });
};
appos.liveFile = async () => file;
appos.files.open = (async () => ({ ids: [file.actor ?? file.id] })) as typeof appos.files.open;
appos.liveWorkers.open = async (id) => Object.assign(new LiveWorker(id), { roles: [shared ?? ("owner" as const)] });
appos.markSpace = async () => 0;
if (localId && __APPOS_STUB_ACTOR__)
  appos.newLiveFile = async () => {
    location.search = "";
    return { id: "stub", kind: "cloud" };
  };

const { embed, embedFile, setSelection } = appos;
/** Keeps what is shown on window.apposStub while it is. */
const kept = (entry: (typeof stub.embeds)[number], shown: { remove(): void }) => {
  stub.embeds.push(entry);
  return {
    remove() {
      shown.remove();
      stub.embeds = stub.embeds.filter((e) => e !== entry);
    },
  };
};
appos.embed = (slot, app, path) => kept({ app, path }, embed(slot, app, path));
appos.embedFile = (slot, address) => kept({ address }, embedFile(slot, address));
appos.setSelection = (selection) => {
  setSelection(selection);
  stub.selection = selection;
};

/** What the platform's connections answer (env.appos.connections reads the same): a refusal, a fetch's answer or the list. */
interface PlatformAnswer {
  refused?: string;
  message?: string;
  ok?: { status: number; headers: Record<string, string>; body: string };
  list?: Connection[];
}
/** appos:connections' fetch and list, answered as the shell would from what the stub's platform.connections answers. */
async function connection({ op, connection: id, request }: Record<string, unknown>) {
  const res = await fetch("/__appos/connections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, input: op === "fetch" ? { id, request } : undefined }) });
  const r = (await res.json()) as PlatformAnswer;
  if (r.refused) throw new CloudError(r.refused, r.message ?? r.refused);
  return op === "fetch" ? { answer: r.ok } : { connections: r.list };
}
