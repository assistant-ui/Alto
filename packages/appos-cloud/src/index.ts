// appos-cloud: what an app's frame uses to reach its backend in the appOS
// cloud (docs/backend.md), and to know its own version.
//
//   import { appos } from "appos-cloud";
//   const cloud = await appos.cloud();          // signed-in user, or throws "signed-out"
//   const mine = cloud.instance("UserState");   // this user's own instance
//   const room = cloud.room("Board", "kitchen"); // a shared room
//   await room.call("addStroke", stroke);        // RPC to a method of the class
//   await room.fetch("/hello");                  // the class's fetch()
//   const url = await cloud.shareLink(room);     // a link that lets others join
//   await backend.fetch("/room/Board/kitchen/x"); // the handle under all of these
//
// The backend has no URL. `fetch()` never reaches it, whatever URL it is
// given: requests go through the backend handle (`backend.fetch`,
// `backend.connect`), a MessagePort to the appOS shell, which adds the app's
// token and sends them on. The app never sees a token or a key.
const VERSION_KEY = "appos:version";
/** Request bodies through the handle, like the cloud's own cap. */
const MAX_BODY = 1024 * 1024;

export class CloudError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status = 0,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "CloudError";
  }
}

// --- The shell, over postMessage

function parentOrigin(): string | undefined {
  if (window.parent === window) return undefined;
  try {
    const a = location.ancestorOrigins?.[0];
    if (a) return a;
  } catch {
    /* not supported */
  }
  try {
    return document.referrer ? new URL(document.referrer).origin : undefined;
  } catch {
    return undefined;
  }
}

let seq = 0;
/** Asks the appOS shell; it answers only frames it opened, on their own origin. */
function ask<T>(
  type: string,
  data: Record<string, unknown> = {},
  timeoutMs = 20_000,
  transfer: Transferable[] = [],
): Promise<T> {
  if (window.parent === window) return Promise.reject(new CloudError("no-shell", "Open this app from appOS."));
  const id = `${Date.now()}-${++seq}`;
  const origin = parentOrigin();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      removeEventListener("message", onMessage);
      reject(new CloudError("timeout", `appOS did not answer ${type}.`));
    }, timeoutMs);
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window.parent || (origin && e.origin !== origin)) return;
      const d = e.data as { type?: string; id?: string; error?: string; message?: string } | null;
      if (d?.type !== `${type}:reply` || d.id !== id) return;
      clearTimeout(timer);
      removeEventListener("message", onMessage);
      if (d.error) reject(new CloudError(d.error, d.message ?? d.error));
      else resolve(d as T);
    };
    addEventListener("message", onMessage);
    // The request carries nothing secret; the answer goes to this origin only.
    window.parent.postMessage({ type, id, ...data }, origin ?? "*", transfer);
  });
}

interface Hello {
  did: string;
  /** The manifest's display version. */
  version: string;
  /** appos.build, when the app has builds: what orders versions. */
  build?: number;
  /** SHA-512 of the app's inner .wbn, hex: the build this frame runs. */
  hash: string;
  /** The file (grain) this frame runs. Missing in appOS before grains. */
  grain?: Grain;
  /** Local grains of this app deleted since it last ran. */
  removed?: string[];
}

/**
 * The file this frame runs: one instance of the app. Local grains of one
 * app share its origin's storage, so keep each one's data under its id.
 * The primary grain (the app's first) owns what the origin held before
 * grains existed. A cloud grain is a room: open it with cloud.room(Class, room).
 */
export interface Grain {
  id: string;
  kind: "local" | "cloud";
  primary: boolean;
  room?: string;
  title?: string;
}

let hello: Promise<Hello> | undefined;
const getHello = () =>
  (hello ??= ask<Hello>("appos:hello").then(
    (h) => {
      if (h.removed?.length) for (const fn of removedListeners) void fn(h.removed);
      removedSeen = h.removed ?? [];
      return h;
    },
    (e) => ((hello = undefined), Promise.reject(e)),
  ));

const removedListeners: ((ids: string[]) => void | Promise<void>)[] = [];
let removedSeen: string[] | undefined;

/** "0.0.1 (12)" for apps with builds, else the version. */
const labelOf = (h: Pick<Hello, "version" | "build">) => (h.build === undefined ? h.version : `${h.version} (${h.build})`);

// --- Versions: one origin, one active version per device

let current:
  | { version: string; build?: number; previousVersion?: string; upgrade?: { from: string; to: string } }
  | undefined;
const upgradeListeners: ((from: string, to: string) => void | Promise<void>)[] = [];

async function ready() {
  if (current) return current;
  const h = await getHello();
  // Kept as a label, so a new build with the same display version still counts.
  const label = labelOf(h);
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(VERSION_KEY);
    localStorage.setItem(VERSION_KEY, label);
  } catch {
    /* storage blocked: every launch looks like a first one */
  }
  current = {
    version: h.version,
    ...(h.build !== undefined ? { build: h.build } : {}),
    ...(stored && stored !== label ? { previousVersion: stored, upgrade: { from: stored, to: label } } : {}),
  };
  if (current.upgrade) for (const fn of upgradeListeners) void fn(current.upgrade.from, current.upgrade.to);
  return current;
}

// --- Sheets the SDK shows by itself (sign in, update, approve)

let sheetHost: HTMLElement | undefined;
function closeSheet() {
  sheetHost?.remove();
  sheetHost = undefined;
}

/** A small modal sheet inside the app's frame. */
export function showSheet(opts: {
  title: string;
  text: string;
  actions?: { label: string; primary?: boolean; run: () => void | Promise<void> }[];
  dismissable?: boolean;
}) {
  closeSheet();
  const host = document.createElement("div");
  host.setAttribute("data-appos-sheet", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host { all: initial; }
    .scrim { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-items: end center;
      background: rgb(0 0 0 / .35); font: 14px/1.4 ui-sans-serif, system-ui, sans-serif; }
    .sheet { box-sizing: border-box; width: min(420px, calc(100vw - 24px)); margin: 12px; padding: 18px;
      border-radius: 14px; background: #fff; color: #111; box-shadow: 0 10px 40px rgb(0 0 0 / .25); }
    h2 { margin: 0 0 6px; font-size: 16px; } p { margin: 0 0 14px; color: #555; }
    .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
    button { font: inherit; padding: 8px 14px; border-radius: 9px; border: 1px solid #ccc; background: transparent; color: inherit; cursor: pointer; }
    button.primary { background: #111; color: #fff; border-color: #111; }
    @media (prefers-color-scheme: dark) { .sheet { background: #1b1b1b; color: #eee; } p { color: #aaa; }
      button { border-color: #444; } button.primary { background: #eee; color: #111; border-color: #eee; } }
  </style><div class="scrim" role="dialog" aria-modal="true"><div class="sheet"><h2></h2><p></p><div class="row"></div></div></div>`;
  root.querySelector("h2")!.textContent = opts.title;
  root.querySelector("p")!.textContent = opts.text;
  const row = root.querySelector(".row")!;
  const actions = [...(opts.actions ?? [])];
  if (opts.dismissable !== false) actions.unshift({ label: "Not now", run: () => {} });
  for (const a of actions) {
    const b = document.createElement("button");
    b.textContent = a.label;
    if (a.primary) b.className = "primary";
    b.onclick = async () => {
      b.disabled = true;
      try {
        await a.run();
      } finally {
        closeSheet();
      }
    };
    row.append(b);
  }
  document.body.append(host);
  sheetHost = host;
}

let appName = document.title || "this app";

/** Shows the built-in sheet for a cloud problem the user can act on. */
export function explain(error: CloudError, room?: Room) {
  switch (error.code) {
    case "signed-out":
      showSheet({
        title: "Sign in to continue",
        text: `Sign in with assistant-ui to use ${appName}'s shared data${room ? " and join this room" : ""}.`,
        actions: [{ label: "Sign in with assistant-ui", primary: true, run: () => void ask("appos:sign-in").catch(() => {}) }],
      });
      break;
    case "update-required": {
      const { version, build } = error.details;
      const runs =
        typeof version !== "string"
          ? `a newer ${appName}`
          : `${appName} ${typeof build === "number" ? labelOf({ version, build }) : version}`;
      showSheet({
        title: "Update to join",
        text: `This ${room ? "room" : "backend"} runs ${runs}. Update to join.`,
        actions: [
          {
            label: "Update",
            primary: true,
            run: () => void ask("appos:update-from-cloud", { hash: error.details.hash }, 120_000).catch(() => {}),
          },
        ],
      });
      break;
    }
    case "upgrade-pending":
    case "upgrade-denied":
      showSheet({
        title: error.code === "upgrade-pending" ? "Waiting for the room owner" : "Update declined",
        text: error.message,
      });
      break;
  }
}

// --- The backend handle: a MessagePort to the shell, never a URL

type Wire =
  | { op: "head"; id: number; status: number; statusText: string; headers: [string, string][] }
  | { op: "chunk"; id: number; data: Uint8Array }
  | { op: "end"; id: number }
  | { op: "error"; id: number; code: string; message: string }
  | { op: "ws-open"; id: number; protocol: string }
  | { op: "ws-message"; id: number; data: string | ArrayBuffer }
  | { op: "ws-close"; id: number; code: number; reason: string; clean: boolean };

interface Pending {
  head?: (res: Response) => void;
  fail?: (e: Error) => void;
  stream?: ReadableStreamDefaultController<Uint8Array>;
  socket?: BackendSocket;
}

let port: Promise<MessagePort> | undefined;
let nextId = 0;
const pending = new Map<number, Pending>();

function onWire(e: MessageEvent) {
  const m = e.data as Wire;
  const p = pending.get(m?.id);
  if (!p) return;
  switch (m.op) {
    case "head": {
      const stream = new ReadableStream<Uint8Array>({
        start: (c) => void (p.stream = c),
        cancel: () => {
          pending.delete(m.id);
          void port?.then((pt) => pt.postMessage({ op: "abort", id: m.id }));
        },
      });
      const nullBody = m.status === 204 || m.status === 205 || m.status === 304;
      p.head?.(new Response(nullBody ? null : stream, { status: m.status, statusText: m.statusText, headers: m.headers }));
      p.head = p.fail = undefined;
      break;
    }
    case "chunk":
      p.stream?.enqueue(m.data);
      break;
    case "end":
      pending.delete(m.id);
      try {
        p.stream?.close();
      } catch {
        /* cancelled */
      }
      break;
    case "error": {
      pending.delete(m.id);
      const err = new CloudError(m.code, m.message);
      if (p.fail) p.fail(err);
      else p.stream?.error(err);
      p.socket?._closed(1006, m.message, false);
      break;
    }
    case "ws-open":
      p.socket?._opened(m.protocol);
      break;
    case "ws-message":
      p.socket?._message(m.data);
      break;
    case "ws-close":
      pending.delete(m.id);
      p.socket?._closed(m.code, m.reason, m.clean);
      break;
  }
}

/** The port to the shell, set up on first use. */
function bridge(): Promise<MessagePort> {
  port ??= (async () => {
    const channel = new MessageChannel();
    channel.port1.onmessage = onWire;
    await ask("appos:backend", {}, 20_000, [channel.port2]);
    return channel.port1;
  })().catch((e) => {
    port = undefined;
    throw e;
  });
  return port;
}

/** A backend path: "/instance/Notes/list", "/room/Board/kitchen/sw". Never a URL. */
function backendPath(input: string | Request): string {
  let path: string;
  if (typeof input === "string") path = input;
  else {
    // A Request made from a path resolves against this page; only that is accepted.
    const u = new URL(input.url);
    if (u.origin !== location.origin) throw new TypeError("backend.fetch takes a backend path, not another site's URL.");
    path = u.pathname + u.search;
  }
  if (!path.startsWith("/") || path.startsWith("//")) {
    throw new TypeError(`backend.fetch takes a path like "/instance/Notes/list", not ${JSON.stringify(path)}.`);
  }
  return path;
}

async function bodyBytes(body: BodyInit | null | undefined): Promise<ArrayBuffer | undefined> {
  if (body === null || body === undefined) return undefined;
  const buf = await new Response(body).arrayBuffer();
  if (buf.byteLength > MAX_BODY) throw new CloudError("too-big", "Request bodies are capped at 1 MB.", 413);
  return buf;
}

/**
 * The app's backend. It has no URL: `fetch()` can't reach it, so a URL that
 * came from anywhere (a link, a message, another site) never becomes a call
 * to it. Paths name an instance and what to send it:
 *
 *   /whoami
 *   /instance/<Class>/<path>          the user's own instance
 *   /room/<Class>/<name>/<path>       a shared room
 */
export const backend = {
  /** Sends a request to the backend; resolves to its streamed response. */
  async fetch(input: string | Request, init: RequestInit = {}): Promise<Response> {
    const path = backendPath(input);
    const req = typeof input === "string" ? undefined : input;
    const method = (init.method ?? req?.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers ?? req?.headers);
    const body = await bodyBytes(init.body !== undefined ? init.body : req && !["GET", "HEAD"].includes(method) ? await req.arrayBuffer() : undefined);
    const signal = init.signal ?? req?.signal;
    signal?.throwIfAborted();
    const pt = await bridge();
    const id = ++nextId;
    return new Promise<Response>((resolve, reject) => {
      pending.set(id, { head: resolve, fail: reject });
      signal?.addEventListener(
        "abort",
        () => {
          const p = pending.get(id);
          pending.delete(id);
          pt.postMessage({ op: "abort", id });
          const reason = signal.reason ?? new DOMException("Aborted", "AbortError");
          if (p?.fail) p.fail(reason);
          else {
            try {
              p?.stream?.error(reason);
            } catch {
              /* already closed */
            }
          }
        },
        { once: true },
      );
      pt.postMessage({ op: "fetch", id, method, path, headers: [...headers], body }, body ? [body] : []);
    });
  },

  /** A WebSocket to the backend, relayed by the shell. */
  async connect(path: string, protocols: string | string[] = []): Promise<BackendSocket> {
    const p = backendPath(path);
    const pt = await bridge();
    const id = ++nextId;
    const socket = new BackendSocket(pt, id);
    pending.set(id, { socket });
    pt.postMessage({ op: "ws", id, path: p, protocols: typeof protocols === "string" ? [protocols] : protocols });
    return socket;
  },
};

/** A WebSocket-like socket over the handle: send, close, open/message/close/error events. */
export class BackendSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  protocol = "";
  binaryType: "arraybuffer" = "arraybuffer";
  onopen: ((e: Event) => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  onerror: ((e: Event) => void) | null = null;
  constructor(
    private readonly port: MessagePort,
    private readonly id: number,
  ) {
    super();
  }
  send(data: string | ArrayBuffer | ArrayBufferView) {
    if (this.readyState !== 1) throw new DOMException("The socket is not open.", "InvalidStateError");
    const out =
      typeof data === "string" || data instanceof ArrayBuffer
        ? data
        : (data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer);
    this.port.postMessage({ op: "ws-send", id: this.id, data: out });
  }
  close(code?: number, reason?: string) {
    if (this.readyState >= 2) return;
    this.readyState = 2;
    this.port.postMessage({ op: "ws-close", id: this.id, code, reason });
  }
  #emit(e: Event) {
    this.dispatchEvent(e);
    const handler = (this as unknown as Record<string, ((e: Event) => void) | null>)[`on${e.type}`];
    handler?.call(this, e);
  }
  /** @internal */
  _opened(protocol: string) {
    this.readyState = 1;
    this.protocol = protocol;
    this.#emit(new Event("open"));
  }
  /** @internal */
  _message(data: string | ArrayBuffer) {
    this.#emit(new MessageEvent("message", { data }));
  }
  /** @internal */
  _closed(code: number, reason: string, clean: boolean) {
    if (this.readyState === 3) return;
    const wasOpen = this.readyState === 1 || this.readyState === 2;
    this.readyState = 3;
    pending.delete(this.id);
    if (!clean && !wasOpen) this.#emit(new Event("error"));
    this.#emit(new CloseEvent("close", { code, reason, wasClean: clean }));
  }
}

// --- Instances

type Init = RequestInit & { json?: unknown };

export class Instance {
  /** The instance's path through the backend handle, like "/room/Board/kitchen". */
  readonly path: string;
  constructor(
    readonly cloud: Cloud,
    path: string,
  ) {
    this.path = path;
  }

  /** backend.fetch() to the class's own fetch handler, at `sub` under the instance. */
  async fetch(sub = "/", init: Init = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    let body = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers.set("content-type", "application/json");
    }
    const { json: _, ...rest } = init;
    const res = await backend.fetch(this.path + (sub.startsWith("/") ? sub : `/${sub}`).replace(/^\/$/, ""), {
      ...rest,
      headers,
      body,
    });
    if (!res.ok && this.cloud.ui) {
      const err = await errorOf(res.clone());
      if (err) explain(err, this instanceof Room ? this : undefined);
    }
    return res;
  }

  /** Calls a method of the backend class. Throws CloudError on failure. */
  async call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    const res = await this.fetch("/_rpc", { method: "POST", json: { method, args } });
    if (!res.ok) throw (await errorOf(res)) ?? new CloudError("rpc-error", `${method} failed (${res.status})`, res.status);
    return ((await res.json()) as { result: T }).result;
  }

  /** What the platform knows about the instance: owner, members, version, a pending update. */
  async info(): Promise<InstanceInfo> {
    return this.#platform<InstanceInfo>("/_info", { method: "GET" });
  }

  /** A WebSocket to the class's fetch handler, through the backend handle. */
  websocket(sub = "/", protocols: string | string[] = []): Promise<BackendSocket> {
    return backend.connect(this.path + (sub.startsWith("/") ? sub : `/${sub}`), protocols);
  }

  async #platform<T>(sub: string, init: Init): Promise<T> {
    const res = await this.fetch(sub, init);
    if (!res.ok) throw (await errorOf(res)) ?? new CloudError("error", `${sub} failed (${res.status})`, res.status);
    return (await res.json()) as T;
  }
  protected platform<T>(sub: string, init: Init) {
    return this.#platform<T>(sub, init);
  }
}

export interface InstanceInfo {
  kind: "user" | "room";
  className: string;
  name?: string;
  owner: string;
  isOwner: boolean;
  members?: string[];
  running?: { version: string; build?: number; hash: string };
  pending?: { version: string; build?: number; hash: string; by: string; denied: boolean };
}

export class Room extends Instance {
  constructor(
    cloud: Cloud,
    readonly className: string,
    readonly name: string,
  ) {
    super(cloud, `/room/${className}/${encodeURIComponent(name)}`);
  }
  /** Joins with a share link's key; afterwards the user is a member. */
  async join(key: string): Promise<void> {
    await this.platform("/_join", { method: "POST", json: { key } });
  }
  members(): Promise<{ owner: string; members: string[] }> {
    return this.platform("/_members", { method: "GET" });
  }
  /** Owner only: adds a user by id (what the dashboard shows as "Your appOS ID"). */
  addMember(user: string) {
    return this.platform<{ owner: string; members: string[] }>("/_members", { method: "POST", json: { user } });
  }
  removeMember(user: string) {
    return this.platform<{ owner: string; members: string[] }>("/_members", { method: "DELETE", json: { user } });
  }
  /** The room's current invite key (made on first use). */
  async inviteKey(): Promise<string> {
    return (await this.platform<{ key: string }>("/_invite", { method: "GET" })).key;
  }
  /** Owner only: a new key; every older share link stops working. */
  async rotateInvite(): Promise<string> {
    return (await this.platform<{ key: string }>("/_invite", { method: "POST" })).key;
  }
  /** Owner only: approves or declines the update a newer client asked for. */
  approveUpgrade(approve: boolean) {
    return this.platform("/_upgrade", { method: "POST", json: { approve } });
  }
  /**
   * Checks the room before connecting: shows the owner a waiting update
   * (Approve / Deny). Returns the info.
   */
  async open(): Promise<InstanceInfo> {
    const info = await this.info();
    if (this.cloud.ui && info.isOwner && info.pending && !info.pending.denied) {
      const p = info.pending;
      showSheet({
        title: "Update this room?",
        text: `Room wants to update ${appName} to ${p.version} (not in the published feed). It runs ${info.running?.version ?? "?"} now.`,
        dismissable: false,
        actions: [
          { label: "Deny", run: () => void this.approveUpgrade(false) },
          { label: "Approve", primary: true, run: () => void this.approveUpgrade(true) },
        ],
      });
    }
    return info;
  }
}

async function errorOf(res: Response): Promise<CloudError | undefined> {
  try {
    const b = (await res.json()) as { error?: string; message?: string } & Record<string, unknown>;
    if (typeof b.error === "string") return new CloudError(b.error, b.message ?? b.error, res.status, b);
  } catch {
    /* not JSON */
  }
  return undefined;
}

// --- The cloud

export class Cloud {
  constructor(
    readonly user: string,
    readonly app: string,
    readonly ui: boolean,
  ) {}

  /** This user's own instance of a class (one per user per app). */
  instance(className: string): Instance {
    return new Instance(this, `/instance/${className}`);
  }

  /** A shared room. Whoever opens it first owns it. */
  room(className: string, name: string): Room {
    return new Room(this, className, name);
  }

  /** Adds a user (their appOS ID) to a room you own. */
  share(room: Room, user: string) {
    return room.addMember(user);
  }

  /** A link that opens this app in appOS and joins the room (its key rides the #fragment). */
  async shareLink(room: Room): Promise<string> {
    const key = await room.inviteKey();
    return (await ask<{ url: string }>("appos:share-link", { room: room.name, key })).url;
  }
}

async function connect({ ui = true }: { ui?: boolean } = {}): Promise<Cloud> {
  await ready().catch(() => undefined);
  try {
    const r = await ask<{ user: string; did: string }>("appos:cloud");
    return new Cloud(r.user, r.did, ui);
  } catch (e) {
    if (ui && e instanceof CloudError) explain(e);
    throw e;
  }
}

/** The room a share link opened this app with ({ room, key }), once; it is removed from the URL. */
function launchRoom(): { room: string; key: string } | undefined {
  const m = /^#appos-room=([^&]+)&k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  return { room: decodeURIComponent(m[1]), key: m[2] };
}

let launched = launchRoom();

export const appos = {
  /** Connects to the appOS cloud as the signed-in user. */
  cloud: connect,
  /** The app's backend: backend.fetch(path), backend.connect(path). No URL reaches it. */
  backend,
  /** { version, previousVersion }: previousVersion only on the first launch after an update. */
  ready,
  /** This build's manifest version (after ready()). */
  get version(): string | undefined {
    return current?.version;
  },
  /** This build's appos.build, if the app has builds (after ready()). */
  get build(): number | undefined {
    return current?.build;
  },
  /**
   * What this origin ran before, on the first launch after an update (after
   * ready()): the version, or "0.0.1 (12)" for apps with builds.
   */
  get previousVersion(): string | undefined {
    return current?.previousVersion;
  },
  /** Runs once, on the first launch after an update: migrate local data here. */
  onUpgrade(fn: (from: string, to: string) => void | Promise<void>) {
    upgradeListeners.push(fn);
    if (current?.upgrade) void fn(current.upgrade.from, current.upgrade.to);
    else void ready().catch(() => {});
  },
  /** The room a share link opened this app with ({ room, key }), the first time it is asked. */
  launchRoom() {
    const l = launched;
    launched = undefined;
    return l;
  },
  /** The file (grain) this frame runs; undefined in appOS from before grains. */
  async grain(): Promise<Grain | undefined> {
    return (await getHello()).grain;
  },
  /**
   * Makes a new file of this app and opens it in its own tab: a cloud room
   * when the user is signed in and the app has a backend, else local.
   */
  newGrain(): Promise<{ id: string; kind: "local" | "cloud"; room?: string }> {
    return ask("appos:new-grain");
  },
  /**
   * Local grains the user deleted since the app last ran: delete their data
   * (it shares this origin). Called once per launch with the ids.
   */
  onGrainRemoved(fn: (ids: string[]) => void | Promise<void>) {
    removedListeners.push(fn);
    if (removedSeen?.length) void fn(removedSeen);
    else void getHello().catch(() => {});
  },
  /** Names the app in the SDK's sheets. */
  setName(name: string) {
    appName = name;
  },
};

export default appos;
