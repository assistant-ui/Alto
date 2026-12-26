// The @alto-os/sdk of a page that scripts/app-stub.mjs serves: the real one, with what would go through an Alto shell
// stood in for, since no shell is around the page. The backend is the stub server's /__alto, the file the page runs
// is the stub's LiveWorker, and the shell's chrome takes no room. Another app's page (alto.embed) or a file
// (alto.embedFile), what the page says is selected (alto.setSelection) and each backend call, by the way it would go
// (`calls`: "shell" for Alto's controls, "direct" for the app's own data: controlCall), are kept on window.altoStub,
// for a check to read, with `alto` itself for a check to call. A sign-in (liveWorker.oauth) takes
// the tab to the stub's own /dbcr/<DID>/start, as outside Alto. Alto's connections (alto.connections.fetch and list,
// alto.github) are the stub's platform.connections (app-stub.mjs), the LiveWorker's too: with none given, none is
// connected. What the shell gives the Files app (alto.files.all() and the rest) is app-stub-files.ts's small index.
// Anything else that asks the shell fails as it does outside Alto.
import { alto, backend, CloudError, LiveWorker, type Connection, type LiveFile, type Selection } from "../packages/sdk/src/index.ts";
import { controlCall } from "../packages/sdk/src/dbat.ts";
import "./app-stub-files.ts";

export * from "../packages/sdk/src/index.ts";
export { default } from "../packages/sdk/src/index.ts";

/**
 * Whether the app has a LiveWorker (app-stub.mjs defines it): its file is then the stub's LiveWorker, else a local one.
 * ?local=<id> opens the file of that id that was made on this device (as Forge's v1 ones). As the shell does
 * signed in, it has moved to the stub's LiveWorker under its own id; ?signedout keeps it on the device. New
 * (alto.newLiveFile()) then opens the stub's LiveWorker as the new file.
 */
declare const __ALTO_STUB_ACTOR__: boolean;
/** That LiveWorker's class, the manifest's first (alto.actors); "" without one. */
declare const __ALTO_STUB_CLASS__: string;
/**
 * Whether the app draws its own start page (alto.startPage): it opens on that, with no file, and ?file=<id> is one of
 * its files. An app without one opens on the stub's LiveWorker, and ?file=<id> is another file of it (one that
 * alto.liveWorkers.create() or New made), so a page that lists the person's files (alto.files.list()) can open them.
 */
declare const __ALTO_STUB_START__: boolean;
const opened = __ALTO_STUB_START__ || __ALTO_STUB_ACTOR__ ? new URLSearchParams(location.search).get("file") : null;
const localId = new URLSearchParams(location.search).get("local");
const signedOut = new URLSearchParams(location.search).has("signedout");
const file: LiveFile = opened
  ? { id: opened, kind: "cloud", primary: false, actor: opened }
  : localId
  ? __ALTO_STUB_ACTOR__ && !signedOut
    ? { id: localId, kind: "cloud", primary: true, actor: "stub" }
    : { id: localId, kind: "local", primary: true }
  : __ALTO_STUB_ACTOR__
    ? { id: "stub", kind: "cloud", primary: true, actor: "stub" }
    : { id: "stub", kind: "local", primary: true };
const stub = {
  embeds: [] as ({ app: string; path: string } | { address: string })[],
  selection: null as Selection | null,
  calls: [] as { via: "shell" | "direct"; method: string; path: string; body?: string }[],
  alto,
  /** What the page asks the shell, offered here first (app-stub.mjs has @alto-os/sdk's ask() do so): an answer, or undefined to ask the shell. */
  ask: (type: string, data: Record<string, unknown>): Promise<unknown> | undefined =>
    type === "alto:connections" && (data.op === "fetch" || data.op === "list") ? connection(data) : undefined,
};
Object.assign(window, { altoStub: stub });

// D: the other of light and dark, as in Alto's shell (workers/dashboard/src/Layout.tsx). Not with a modifier, held down,
// while typing, or when the page takes the key. The kit's theme does it, loaded once it is needed: on the first press, or
// before the page draws, to show what was chosen before. The page fades from the one to the other, as the shell's does
// (workers/dashboard/src/lib/theme.ts shift, tailwind.css).
const theme = () => import("../packages/ui/src/kit/theme.tsx");
const themeKept = (() => {
  try {
    return localStorage.getItem("theme");
  } catch {
    return null;
  }
})();
// Not awaited: the kit imports this module, so each would wait for the other. The page is held from showing instead.
if (themeKept) {
  const page = document.documentElement.style;
  page.colorScheme = themeKept;
  page.visibility = "hidden";
  void theme().finally(() => (page.visibility = ""));
}
const fade = document.createElement("style");
fade.textContent = "::view-transition-old(root), ::view-transition-new(root) { animation-duration: 300ms; animation-timing-function: ease-in-out; }";
document.head.append(fade);
document.addEventListener("keydown", (e: KeyboardEvent) => {
  if (e.key.toLowerCase() !== "d" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat || e.defaultPrevented) return;
  if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
  void theme().then(({ isDark, setDark }) => {
    const change = () => setDark(!isDark());
    if (typeof document.startViewTransition !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches) return change();
    document.startViewTransition(async () => {
      change();
      await new Promise((drawn) => setTimeout(drawn));
    });
  });
});

// The stub's LiveWorker takes the page's requests as its owner (app-stub.mjs), so the page holds that role, as open() says.
// ?role=editor (or viewer) has the page see itself so instead, and its requests come as someone else's with that role:
// a file someone else shared with the person, "guest", or ?user=<id> to tell several such people apart.
const role = new URLSearchParams(location.search).get("role");
const shared = role === "editor" || role === "viewer" ? role : undefined;
const sharedWith = new URLSearchParams(location.search).get("user") || "guest";

// Every call goes to the stub, with no broker to ask for a token; `via` says which way it would go under Alto.
backend.fetch = async (path: string | Request, init: RequestInit = {}) => {
  if (typeof path !== "string") throw new TypeError("The stub's backend.fetch takes a backend path.");
  const method = (init.method ?? "GET").toUpperCase();
  stub.calls.push({ via: controlCall(path, method) ? "shell" : "direct", method, path, ...(typeof init.body === "string" ? { body: init.body } : {}) });
  const headers = new Headers(init.headers);
  if (shared) {
    headers.set("x-alto-user", sharedWith);
    headers.set("x-alto-roles", shared);
  }
  return fetch(`/__alto${path}`, { ...init, headers });
};
backend.connect = async (path: string, protocols: string | string[] = []) => {
  const list = typeof protocols === "string" ? [protocols] : protocols;
  const u = new URL(`/__alto${path}`, location.href);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  if (shared) {
    u.searchParams.set("stub_user", sharedWith);
    u.searchParams.set("stub_role", shared);
  }
  return new WebSocket(u.href, list);
};
alto.liveFile = async () => (__ALTO_STUB_START__ && !opened && !localId ? undefined : file);
alto.files.open = (async () => ({ ids: [file.actor ?? file.id] })) as typeof alto.files.open;
alto.liveWorkers.open = async (id) => Object.assign(new LiveWorker(id), { roles: [shared ?? ("owner" as const)] });
alto.markSpace = async () => 0;
/** A file of the app in this tab, with the rest of the address (?role) as it is. "stub" is the one an app without a start page opens on. */
const go = (id: string) => {
  const to = new URL(location.href);
  if (id === "stub") to.searchParams.delete("file");
  else to.searchParams.set("file", id);
  location.assign(to);
};
if (__ALTO_STUB_START__ || __ALTO_STUB_ACTOR__) {
  const entry = (id: string, name: string) => ({ name, folder: "", host: "Alto cloud", shared: false, address: id, actor: id });
  alto.files.list = async () => {
    const { files } = (await (await fetch("/__alto/actors")).json()) as { files: { id: string; title: string }[] };
    // The stub's own file is in no list of the server's: an app without a start page has it first.
    return [...(__ALTO_STUB_START__ ? [] : [entry("stub", "Stub")]), ...files.map((f) => entry(f.id, f.title))];
  };
  const pick = alto.files.open;
  alto.files.open = (async (address?: unknown) => (typeof address === "string" ? go(address) : __ALTO_STUB_START__ ? null : pick())) as typeof alto.files.open;
}
if (__ALTO_STUB_START__) {
  alto.files.rename = async (address, name) => {
    await fetch(`/__alto/actors/${address}`, { method: "PUT", body: JSON.stringify({ title: name }) });
    return name;
  };
  alto.setTitle = async (title) => {
    document.title = title;
    if (opened) await fetch(`/__alto/actors/${opened}`, { method: "PUT", body: JSON.stringify({ title }) });
  };
}
if (localId && __ALTO_STUB_ACTOR__)
  alto.newLiveFile = async () => {
    location.search = "";
    return { id: "stub", kind: "cloud" };
  };
// New, for an app with a LiveWorker: another file of its first class, opened in this tab (Alto opens it in its own).
else if (__ALTO_STUB_ACTOR__)
  alto.newLiveFile = async () => {
    const { id } = await alto.liveWorkers.create(__ALTO_STUB_CLASS__);
    go(id);
    return { id, kind: "cloud" };
  };

const { embed, embedFile, setSelection } = alto;
/** Keeps what is shown on window.altoStub while it is. */
const kept = (entry: (typeof stub.embeds)[number], shown: { remove(): void }) => {
  stub.embeds.push(entry);
  return {
    remove() {
      shown.remove();
      stub.embeds = stub.embeds.filter((e) => e !== entry);
    },
  };
};
alto.embed = (slot, app, path) => kept({ app, path }, embed(slot, app, path));
alto.embedFile = (slot, address) => kept({ address }, embedFile(slot, address));
alto.setSelection = (selection) => {
  setSelection(selection);
  stub.selection = selection;
};

/** What the platform's connections answer (env.alto.connections reads the same): a refusal, a fetch's answer or the list. */
interface PlatformAnswer {
  refused?: string;
  message?: string;
  ok?: { status: number; headers: Record<string, string>; body: string };
  list?: Connection[];
}
/** alto:connections' fetch and list, answered as the shell would from what the stub's platform.connections answers. */
async function connection({ op, connection: id, request }: Record<string, unknown>) {
  const res = await fetch("/__alto/connections", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, input: op === "fetch" ? { id, request } : undefined }) });
  const r = (await res.json()) as PlatformAnswer;
  if (r.refused) throw new CloudError(r.refused, r.message ?? r.refused);
  return op === "fetch" ? { answer: r.ok } : { connections: r.list };
}
