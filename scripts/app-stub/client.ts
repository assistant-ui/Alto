// The @alto-os/sdk of a page that startStub serves: the real one, with what would go through an Alto shell
// stood in for, since no shell is around the page. The backend is the stub server's /__alto, the file the page runs
// is the stub's LiveWorker, and the shell's chrome takes no room. Another app's page (alto.embed) or a file
// (alto.embedFile), what the page says is selected (alto.setSelection) and each backend call, by the way it would go
// (`calls`: "shell" for Alto's controls, "direct" for the app's own data: controlCall), are kept on window.altoStub,
// for a check to read, with `alto` itself for a check to call. A sign-in (liveWorker.oauth) takes
// the tab to the stub's own /dbcr/<DID>/start, as outside Alto. Alto's connections (alto.connections.fetch and list,
// alto.github) are the stub's platform.connections, the LiveWorker's too: with none given, none is
// connected. ?agents=made-up gives the person agent sessions (agents.ts). What the shell gives the Files app (alto.files.all() and the rest) is a small local index.
// Anything else that asks the shell fails as it does outside Alto.
import { alto, backend, CloudError, LiveWorker, type Connection, type Selection } from "../../packages/sdk/src/index.ts";
import { controlCall } from "../../packages/protocol/src/shell-calls.ts";
import { appAnswer } from "../../packages/sdk/src/page/answer.ts";
import { leaving } from "../../packages/sdk/src/page/leaving.ts";
import { madeUpSessions } from "./agents.ts";
import "./files.ts";
import { installLiveFiles } from "./live-files.ts";
import { installTheme } from "./theme.ts";

export * from "../../packages/sdk/src/index.ts";
export { default } from "../../packages/sdk/src/index.ts";

const stub = {
  embeds: [] as ({ app: string; path: string } | { address: string })[],
  selection: null as Selection | null,
  calls: [] as { via: "shell" | "direct"; method: string; path: string; body?: string }[],
  alto,
  /** The SDK's ask() tries the stub first. Return undefined to ask the shell. */
  ask: (type: string, data: Record<string, unknown>): Promise<unknown> | undefined =>
    type === "alto:connections" && (data.op === "fetch" || data.op === "list")
      ? connection(data)
      : madeUpSessions && (type === "alto:agents-list" || type === "alto:agents-watch")
        ? Promise.resolve({ sessions: madeUpSessions })
        : undefined,
  /**
   * Set by a check, for answers that come late or never: called once the backend has handled a request, before the page
   * hears. The page waits for what it returns; where it throws, the answer is lost, and a WebSocket closes. `body` is the
   * request's, or the message a WebSocket brought.
   */
  hold: undefined as ((path: string, body: unknown) => unknown) | undefined,
};
Object.assign(window, { altoStub: stub });

installTheme();

// The stub's LiveWorker takes the page's requests as its owner (app-stub.mjs), so the page holds that role, as open() says.
// ?role=editor (or viewer) has the page see itself so instead, and its requests come as someone else's with that role:
// a file someone else shared with the person, "guest", or ?user=<id> to tell several such people apart.
const role = new URLSearchParams(location.search).get("role");
const shared = role === "editor" || role === "viewer" ? role : undefined;
const sharedWith = new URLSearchParams(location.search).get("user") || "guest";
// ?info=fail: worker.info() fails, as with a cloud that doesn't answer, for what a page then says or asks.
const infoFails = new URLSearchParams(location.search).get("info") === "fail";

// Every call goes to the stub, with no broker to ask for a token; `via` says which way it would go under Alto.
backend.fetch = async (path: string | Request, init: RequestInit = {}) => {
  if (typeof path !== "string") throw new TypeError("The stub's backend.fetch takes a backend path.");
  const method = (init.method ?? "GET").toUpperCase();
  stub.calls.push({ via: controlCall(path, method) ? "shell" : "direct", method, path, ...(typeof init.body === "string" ? { body: init.body } : {}) });
  if (infoFails && /^\/actor\/[^/?]+\/_info(\?|$)/.test(path)) return Response.json({ error: "unavailable", message: "The stub was asked to fail this (?info=fail)." }, { status: 503 });
  const headers = new Headers(init.headers);
  if (shared) {
    headers.set("x-alto-user", sharedWith);
    headers.set("x-alto-roles", shared);
  }
  // As a page goes, as the SDK sends it then (packages/sdk/src/page/leaving.ts).
  const answer = await fetch(`/__alto${path}`, { ...init, headers, ...(leaving.now && { keepalive: true }) });
  if (stub.hold) {
    // As a fetch still on its way, it ends as soon as its signal aborts.
    const { signal } = init;
    signal?.throwIfAborted();
    const over = new AbortController();
    const aborted = new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason), { signal: over.signal }));
    await Promise.race([aborted, (async () => stub.hold?.(path, init.body))()]).finally(() => over.abort());
  }
  // As the SDK hands it on: the stub's server names the role, as the cloud does.
  return appAnswer(answer);
};
backend.connect = async (path: string, protocols: string | string[] = []) => {
  const list = typeof protocols === "string" ? [protocols] : protocols;
  const u = new URL(`/__alto${path}`, location.href);
  u.searchParams.set("stub_page", location.pathname + location.search);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  if (shared) {
    u.searchParams.set("stub_user", sharedWith);
    u.searchParams.set("stub_role", shared);
  }
  const ws = new WebSocket(u.href, list);
  let line: Promise<unknown> = Promise.resolve();
  let held = 0;
  // Ahead of the page's own listeners: a held message is dispatched again after its wait, in the order they came, unless the socket has closed.
  ws.addEventListener("message", (e) => {
    if (!e.isTrusted || (!stub.hold && !held)) return;
    e.stopImmediatePropagation();
    held++;
    line = Promise.all([(async () => stub.hold?.(path, e.data))(), line]).then(() => {
      held--;
      if (ws.readyState === WebSocket.OPEN) ws.dispatchEvent(new MessageEvent("message", { data: e.data }));
    });
    line.catch(() => ws.close());
  });
  return ws;
};
installLiveFiles();
alto.liveWorkers.open = async (id) => Object.assign(new LiveWorker(id), { roles: [shared ?? ("owner" as const)] });
// ?mark=<px>: a shell that draws a mark of its own that wide over the start of the app's top row (an app open by itself).
alto.markSpace = async () => Number(new URLSearchParams(location.search).get("mark")) || 0;
// What there is to link to, which Alto asks the person about once: here the first call that may ask is their yes.
let linksAllowed = false;
alto.files.links = async ({ ask = true } = {}) => {
  if (!(linksAllowed ||= ask)) throw new CloudError("not-asked", "This app hasn't asked to see the names of your files.");
  const link = (kind: "file" | "app" | "chat", name: string, ext: string, path: string) => {
    const did = `did:web:alto-os.com:apps:${ext}`;
    return { kind, name, url: `https://alto-os.com/${path.replace("*", encodeURIComponent(did))}`, app: { did, name: ext[0]!.toUpperCase() + ext.slice(1), ...(kind === "file" ? { ext } : {}) } };
  };
  return [
    ...[["Launch board", "canvas"], ["Alto-Satin.png", "preview"], ["Q1 plan", "slides"], ["Demo.mp4", "preview"], ["Landing", "frame"]].map(([name, ext], i) => link("file", name!, ext!, `a/*/cloud-File-stub${i}`)),
    ...["Canvas", "Slides", "Stickies"].map((name) => link("app", name, name.toLowerCase(), "a/*")),
    ...["A tracker for my plants", "Make the header smaller", "Which font does Alto use on the home screen?"].map((name, i) => link("chat", name, "chat", `chat/stub${i}`)),
  ];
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
