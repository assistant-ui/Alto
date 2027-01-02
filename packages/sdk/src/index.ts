// @alto-os/sdk: what an app's frame uses to reach its LiveWorkers
// (the frame protocol, "Backend & live files"), and to know its own version.
//
//   import { alto } from "@alto-os/sdk";
//   const { id } = await alto.liveWorkers.create("Board"); // on the user's default host
//   const board = await alto.liveWorkers.open(id);
//   await board.call("addStroke", stroke);              // RPC to a method of the class
//   await board.fetch("/hello");                        // the class's fetch()
//   await alto.share(id);                              // Alto's Share sheet: people and links
//
// The backend has no URL of the app's own: `backend.fetch` and `backend.connect` reach it. The app's data (a file's
// routes, its server's) goes straight from this frame to the host it reaches (callTarget: the file's host, or the
// shell's own for the app's server), with the app's own token from that host's broker (DBAT), so Alto's shell never
// carries it. Alto's controls (controlCall: the app's files, a file's info, people, room and upgrade, and what only
// the shell does) go over a MessagePort to the shell, which answers or sends them on itself. `backend.token()` gives
// the app its token, for a backend outside Alto.
//
// Light or dark comes from the shell too, as plain prefers-color-scheme (the
// frame's CSS color-scheme): style with @media or light-dark(), read it with
// matchMedia. Nothing here for it.
//
// Another app's page can live in this one (alto.embed), and so can a file, in the app that opens it
// (alto.embedFile), and this one tells them what is selected (alto.setSelection):
//   const composer = alto.embed(slot, "did:web:…:board", "/composer");   // the Board's composer, in `slot`
//   const week = alto.embedFile(slot, "https://…/simon/team.cal");       // that calendar, live, read-only, in Calendar
//   alto.setSelection({ label: "Lines 12 to 14", address: "/plan", lines: [12, 14], text });   // it quotes what is selected here
// The shown page reads it with alto.onSelection(fn). So does the person's assistant, the app they picked in Alto's
// Settings, while its panel is open, and it hears the app and file in front: alto.onAssistantContext(fn).
import { cliInstallLine } from "./page/cli-line.ts";
import { LanguageModel } from "./page/language-model.ts";
import { experimentalHosts } from "./experimental-hosts.ts";
import { experimentalAssistant } from "./experimental-assistant.ts";
import { experimentalSite } from "./page/experimental-site.ts";
import { directSocket } from "./page/dbat.ts";
import { baseName } from "../../protocol/src/file-names.ts";
import { controlCall } from "../../protocol/src/shell-calls.ts";
import { leaving } from "./page/leaving.ts";
import { CloudError } from "./page/cloud-error.ts";
import { reportError } from "./page/report-error.ts";
import { PERSON_MS, ask, ON_RESTART, restartListeners, mayRestart, tell } from "./page/shell-ask.ts";
import { getHello, removedListeners, removedSeen, deliverRemoved } from "./page/hello.ts";
import { type Linkable, type AppFile, type IndexedFolder, type FileIndex, type TrashedFile, type LiveFile, openFiles, openInApp } from "./page/files.ts";
import { embed, embedFile, embedData, setSelection, onSelection, onData, answer, card, delayShow, onInstalled, onAssistantContext } from "./page/embed.ts";
import { current, upgradeListeners, ready, type UpdateCheck } from "./page/versions.ts";
import { liveText, shareFile } from "./page/live-text.ts";
import { type Capability, type PermissionState, hostsLine, assistantLine, capError, transcribe } from "./page/capabilities.ts";
import { type Connection, connectionFetch, githubFetch, githubPermission } from "./page/connections.ts";
import { type AgentSession, watchConversation, opened, pageFile, agentWatchers, watchedAgents, startWatchingAgents, stopWatchingAgents, type DraftLog } from "./page/agents.ts";
import { directBackend, lastCall, tokenAhead, dbatToken, shellIsHome } from "./page/backend-direct.ts";
import { backendPath, bodyBytes, ownAnswer, ownCall, signInFirst, portCall, tellSeen } from "./page/backend.ts";
import { type LiveWorkerEntry, liveWorkerJson, LiveWorker, share, onAccess } from "./page/live-workers.ts";

export type { OAuthClient, OAuthState } from "./page/oauth.ts";

export { LanguageModel } from "./page/language-model.ts";
export type {
  Availability as LanguageModelAvailability,
  CallUsage as LanguageModelCallUsage,
  CreateOptions as LanguageModelCreateOptions,
  Input as LanguageModelInput,
  Message as LanguageModelMessage,
  Params as LanguageModelParams,
  PromptOptions as LanguageModelPromptOptions,
  Tool as LanguageModelTool,
  Usage as LanguageModelUsage,
} from "./page/language-model.ts";
export { CloudError } from "./page/cloud-error.ts";
export { type Linkable, type IndexedFile, type AppFile, type IndexedFolder, type FileIndex, type TrashedFile, type LiveFile } from "./page/files.ts";
export { type Selection, type EmbeddedSelection, type AssistantContext } from "./page/embed.ts";
export { type LiveTextStatus, LiveText } from "./page/live-text.ts";
export { type Capability, type PermissionState, type StreamPart, aiCall, type VoiceEvent } from "./page/capabilities.ts";
export { type ConnectionInit, type Connection, type GithubPermission } from "./page/connections.ts";
export { type AgentSession, type AgentMessage as unstable_AgentMessage } from "./page/agents.ts";
export { explain } from "./page/sheets.ts";
export { type LiveWorkerRole, type LiveWorkerEntry, type LiveWorkerInfo, type LiveWorkerProfile, LiveWorker, type AccessChange } from "./page/live-workers.ts";

/**
 * The app's backend. It takes a path, never a URL, so a URL that came from
 * anywhere (a link, a message, another site) never becomes a call with the
 * app's token. Paths name what to ask:
 *
 *   /whoami                    who the token is for
 *   /server/<path>             the app's own server (alto.server in its manifest), as /<path>
 *   /actors                    GET: the user's LiveWorkers; POST /actors/<Class>: a new one
 *   /actor/<id>/<path>         one LiveWorker
 */
export const backend = {
  /**
   * Sends a request to the backend; resolves to its streamed response, whatever its status. The app's data (a file's
   * own routes, /server/…, /whoami) goes straight from this app's origin to the host the file is on, with this app's
   * own token (backend.token()), so Alto's shell never carries it; Alto's controls (/actors, /trash, a file's _info,
   * people, room and upgrade, and what only the shell does) go through the shell. Rejects with a CloudError when there
   * is no host to ask ("no-broker": nobody is signed in, with Alto's Sign in sheet), the host wants the person first
   * ("login_required", "consent_required"), or the page's host isn't the file's ("wrong-host").
   */
  async fetch(input: string | Request, init: RequestInit = {}): Promise<Response> {
    const path = backendPath(input);
    const req = typeof input === "string" ? undefined : input;
    const method = (init.method ?? req?.method ?? "GET").toUpperCase();
    const headers = new Headers(init.headers ?? req?.headers);
    const signal = init.signal ?? req?.signal;
    signal?.throwIfAborted();
    const asEver = async () => {
      const encoded = await bodyBytes(
        init.body !== undefined ? init.body : req && !["GET", "HEAD"].includes(method) ? req.body : undefined,
        signal,
      );
      const body = encoded.bytes;
      if (encoded.type && !headers.has("content-type")) headers.set("content-type", encoded.type);
      // The app's data goes straight to its file's host with its own token: the shell never carries it. Only Alto's
      // controls (its files, who is on one, its room and build) go through the shell.
      if (!controlCall(path, method)) return ownCall(path, { method, headers, ...(body && method !== "GET" && method !== "HEAD" ? { body } : {}), signal });
      return portCall(path, method, headers, body, signal);
    };
    // A page that goes has no time to wait for anything, and the browser drops what it sends (WebKit, when it goes to
    // another): sent so that it outlives the page, once, or as ever where it can't be.
    const last = leaving.now && !req && method !== "GET" && (init.body == null || typeof init.body === "string") && !controlCall(path, method);
    return last ? lastCall(path, { method, headers, signal, ...(init.body != null && { body: init.body as string }) }, asEver, async (res) => ownAnswer(await getHello(), path, res)) : asEver();
  },

  /**
   * A WebSocket to the backend, straight from the app's origin with its own token (backend.connect): the shell never
   * carries it. Live connections reach files in the Alto cloud; another host answers whether it takes them. A host
   * whose own page is the shell (shellIsHome) carries no sockets: "unsupported", and the app uses its HTTP transport.
   */
  async connect(path: string, protocols: string | string[] = []): Promise<WebSocket> {
    const p = backendPath(path);
    const h = await getHello();
    if (await shellIsHome(h, p)) throw new CloudError("unsupported", "This app's host carries no live connections.");
    const ws = await directBackend(h, p).then((b) => directSocket(b, p, typeof protocols === "string" ? [protocols] : protocols)).catch((e: unknown) => signInFirst(h, p, e));
    // The host let the person in. As a 200: the shell takes no 101 here. Without a role, which a page can't read from a socket.
    ws.addEventListener("open", () => tellSeen(h, p, 200), { once: true });
    return ws;
  },

  /** This app's own token from its file's host (backend.token): `{ token, expires_in }`. */
  token: (): Promise<{ token: string; expires_in: number }> => dbatToken(),

};

/** The LiveWorker a share link opened this app on, and the link's key, as the shell passes them. */
function launchLinkOnce(): { actor: string; key: string } | undefined {
  if (typeof location === "undefined") return undefined;
  const m = /^#alto-actor=([^&]+)&k=([A-Za-z0-9_-]+)$/.exec(location.hash);
  if (!m) return undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  return { actor: decodeURIComponent(m[1]), key: m[2] };
}

const liveWorkers = {
  /**
   * A new LiveWorker of class `name`, owned by the user, on their default host.
   * Experimental `title` suggests an initial file name. Older shells ignore it.
   * `host` says where it went: "cloud" or the host's name.
   */
  create(name: string, { title }: { title?: string } = {}) {
    const label = baseName(title, "");
    return liveWorkerJson<LiveWorkerEntry & { url: string; host: string }>(`/actors/${encodeURIComponent(name)}${label ? `?name=${encodeURIComponent(label)}` : ""}`, { method: "POST" });
  },
  /**
   * A connection to a LiveWorker the user holds a role in. Rejects with "not-member" otherwise. A share link that
   * launched this app on `id` is joined first, so opening the file's actor works for someone new to it.
   */
  async open(id: string): Promise<LiveWorker> {
    if (launchLink && launchLink.actor === id) return (await liveWorkers.launched())!;
    const a = new LiveWorker(id);
    void tokenAhead(a.path).catch(() => {});
    await a.info();
    opened.add(id);
    return a;
  },
  /** The LiveWorkers the user owns or holds a role in, on every host. */
  async list(): Promise<LiveWorkerEntry[]> {
    return (await liveWorkerJson<{ actors: LiveWorkerEntry[] }>("/actors")).actors;
  },
  /**
   * Owner only: takes `user`'s role in LiveWorker `id` away (a pending invite of theirs is withdrawn). A share link
   * doesn't let them back in. Works from the app's page and its server alike: taking access away is the app's to do;
   * adding someone is the person's, in Alto's Share sheet (`alto.share(id)`).
   */
  async revoke(id: string, user: string): Promise<void> {
    await liveWorkerJson(`${new LiveWorker(id).path}/_members`, { method: "DELETE", json: { user } });
  },
  /**
   * The LiveWorker a share link opened this app on, once joined (the person said yes to the link in Alto, which
   * joined it; this asks once per launch). Undefined when the app was not opened from one.
   */
  async launched(): Promise<LiveWorker | undefined> {
    const l = launchLink;
    if (!l) return undefined;
    // One join for the link, however many open() it: the link is spent once the join succeeds, or once the file
    // refuses it for good (a 4xx: revoked, expired, removed). A join that failed otherwise is tried again next time.
    joining ??= (async () => {
      const a = new LiveWorker(l.actor);
      try {
        await liveWorkerJson(`${a.path}/_join`, { method: "POST", json: { key: l.key } });
      } catch (e) {
        const status = (e as { status?: unknown }).status;
        if (typeof status === "number" && status >= 400 && status < 500 && status !== 429) launchLink = undefined;
        joining = undefined;
        throw e;
      }
      launchLink = undefined;
      await a.info();
      return a;
    })();
    return joining;
  },
};

const permissions = {
  /** The grant now: "prompt" until the user has answered. */
  async query(cap: Capability): Promise<PermissionState> {
    return (await ask("alto:permission", { cap })).state;
  },
  /** Asks the user (the shell's prompt) if they never have; the answer is remembered per app. */
  async request(cap: Capability): Promise<PermissionState> {
    return (await ask("alto:permission", { cap, request: true }, PERSON_MS)).state;
  },
};

const connections = {
  /**
   * Asks the person to connect this app to the server at `url`, in Alto's own dialog: they sign in at the server
   * (MCP's OAuth) or type a key there, never into the app's page. Answers the new connection's { id }; throws
   * "denied" when they don't, and "rate-limited", with no dialog, past 5 of what the app asks Alto to show in 10
   * seconds. `liveWorker`: the file whose LiveWorker is to use it (env.alto.connections), for the file's owner and
   * editors; by default the file this page runs.
   */
  async add(input: { url: string; label?: string; liveWorker?: string }): Promise<{ id: string }> {
    return (await ask("alto:connections", { op: "add", url: input.url, label: input.label, liveWorker: input.liveWorker }, PERSON_MS)).connection;
  },
  /** The connections this app may use now: GitHub and atproto once the person connected each and allowed the app, and the ones they added for it. */
  async list(): Promise<Connection[]> {
    return (await ask("alto:connections", { op: "list" })).connections;
  },
  fetch: connectionFetch,
  /** Removes a connection the person added for this app: Alto forgets its key or sign-in. False when there was none. */
  async remove(id: string): Promise<boolean> {
    return (await ask("alto:connections", { op: "remove", connection: id })).removed;
  },
};

const github = { fetch: githubFetch, permission: githubPermission };

// Drafts: apps the person's assistant makes for them (alto.drafts, the "drafts" entry of alto.apis). For now it is for the
// app that holds the assistant role alone (alto.roles): any other's call rejects with CloudError "not-assistant", whose
// message says what the person can do. Alto keeps them on this device beside the person's own, runs each on an origin of
// its own, and asks the person for what it uses, naming this app.
// Versions, and what a draft is about, are this app's to keep.
const drafts = {
  /**
   * Makes a draft named `name` of `files`: text by path, "/index.html" its page. Plain HTML, CSS and ES modules, which run
   * with no build step. It shows at once while the person is looking at this page.
   * Resolves to its id: keep it, as nothing lists them. Rejects with CloudError "not-assistant", "too-big" (5 MB a
   * file, 32 MB together), "too-many" (50 drafts of this app's here).
   */
  async create(name: string, files: Record<string, string>): Promise<string> {
    return (await ask("alto:drafts-create", { name, files }, PERSON_MS)).draft;
  },
  /**
   * Its files now, which the person may have changed. Like every call on a draft, it rejects with CloudError "no-draft"
   * for one this app neither made nor was let into, one the person deleted, and one made in another browser.
   */
  async read(id: string): Promise<Record<string, string>> {
    return (await ask("alto:drafts-read", { draft: id }, PERSON_MS)).files;
  },
  /** Writes these files, null deleting one: all of them or, when it rejects, none. A draft that runs starts again once this app is done: it asks for the draft's logs, or has no answer of the model under way and wrote nothing for a second. What is on Home stays as it is. */
  async write(id: string, files: Record<string, string | null>): Promise<void> {
    await ask("alto:drafts-write", { draft: id, files }, PERSON_MS);
  },
  /** Shows it. Only from the person's click or key press in this app: else CloudError "needs-user-gesture". */
  async open(id: string): Promise<void> {
    await ask("alto:drafts-open", { draft: id }, PERSON_MS);
  },
  /** What it logged after the line `since` (its seq), oldest first, uncaught errors too, once it started with what was written. CloudError "not-running" while it isn't open in this window. */
  async logs(id: string, since = 0): Promise<DraftLog[]> {
    return (await ask("alto:drafts-logs", { draft: id, since }, PERSON_MS)).logs;
  },
};

const agents = {
  /**
   * Starts an agent session with this file open in it (as editor at most), its agent hearing this file's MCP events,
   * and `brief` its first words. Alto asks first: once per app for "agents", then in its own sheet each time, where the
   * person picks the host, the agent and the folder and sees `name` and `brief`. `provider`: the agent the sheet
   * offers first (Claude Code when none). `model` and `effort`: what it runs on, in that agent's own words ("opus", "high"),
   * its own choice when left out. The person may change or clear all three there, and a host whose app is from
   * before Dec 24, 2026 takes neither. Resolves to the session, or null when they
   * cancel. Rejects with CloudError "unsupported" for a provider no host runs yet (Claude Code and Codex today).
   * The app's agent hears it through the file's own MCP events, and answers through its tools (alto.mcp). This file can
   * also read the conversation of a session with `conversation` (watchConversation), stop its turn on hosts that support it (interrupt), and write to the agent of one with `writes` (send).
   */
  async start(opts: { name?: string; brief?: string; provider?: "claude" | "codex" | "antigravity"; model?: string; effort?: string } = {}): Promise<AgentSession | null> {
    return (await ask("alto:agents-start", { ...pageFile(), ...(opts.name !== undefined ? { name: opts.name } : {}), ...(opts.brief !== undefined ? { brief: opts.brief } : {}), ...(opts.provider !== undefined ? { provider: opts.provider } : {}), ...(opts.model !== undefined ? { model: opts.model } : {}), ...(opts.effort !== undefined ? { effort: opts.effort } : {}) }, PERSON_MS)).session;
  },
  /**
   * Experimental: it may change or go without notice. Whether start() has anything to offer this person: they have a
   * host that runs agents (online or not), or may connect one. False: its sheet has nothing to pick, so an app can leave
   * its button out. It never asks the person: undefined until they allowed the app agent sessions, as start(), attach(),
   * list() and watch() ask. Show the button then, or ask again once one of those answered.
   */
  async canStart(): Promise<boolean | undefined> {
    return (await ask("alto:agents-can-start", pageFile(), PERSON_MS)).can;
  },
  /**
   * Opens this file in one of the person's live sessions (as editor at most), and its agent hears this file's MCP
   * events as well as what it heard. A session that has this file open already (list()) joins at once. Any other only
   * through Alto's picker, where the person picks one of their live sessions (`id` picked first); the app never sees
   * the others. Resolves to the session, or null when they cancel. Rejects with CloudError "no-session" for an id that
   * isn't one of their live sessions.
   */
  async attach(id?: string): Promise<AgentSession | null> {
    return (await ask("alto:agents-attach", { ...pageFile(), ...(id !== undefined ? { session: id } : {}) }, PERSON_MS)).session;
  },
  /**
   * The person's live sessions that have this file open, newest first. One that isn't in it ended, or let go of the file.
   * Rejects with CloudError "try-again" while Alto can't tell.
   */
  async list(): Promise<AgentSession[]> {
    return (await ask("alto:agents-list", pageFile(), PERSON_MS)).sessions;
  },
  watchConversation,
  /**
   * Highly experimental: it may change or go without notice. Writes to the agent of a session with `writes`: up to
   * 8,000 characters, 10 messages and stops a minute together. The agent is told that this app wrote it, not the
   * person: nothing in it is their approval. Resolves once the host has it: one that went offline just then gets it
   * when it is back, if this file may still write. Rejects with CloudError "try-again" while the agent starts,
   * "unsupported" for one that can't be told whose words they are (its host's program is older), "too-many",
   * "too-long", "offline" or "forbidden".
   */
  async send(id: string, text: string): Promise<void> {
    await ask("alto:agents-conversation", { op: "send", session: id, text }, PERSON_MS);
  },
  /**
   * Highly experimental: it may change or go without notice. Stops the current turn of a session with `conversation`
   * and keeps the session open. Rejects with CloudError "try-again" while the agent starts, or when the host can't
   * stop it just then, such as with a question open on its screen, "idle" when no turn runs, "too-many" after 10
   * messages and stops in a minute, or "unsupported" if its host doesn't accept interrupts from apps for this agent.
   */
  async interrupt(id: string): Promise<void> {
    await ask("alto:agents-conversation", { op: "interrupt", session: id }, PERSON_MS);
  },
  /**
   * Closes this file in that session, and the files the person opened there with it: its agent no longer reads or hears
   * them. One without it: nothing.
   */
  async detach(id: string): Promise<void> {
    await ask("alto:agents-detach", { ...pageFile(), session: id }, PERSON_MS);
  },
  /**
   * Ends a session this app started from this file: its agent stops, and it is in the person's Trash for 30 days. Rejects
   * with CloudError "no-session" for one that isn't among list()'s (it ended, or isn't the person's), and "forbidden"
   * for one of list()'s this app didn't start, "try-again" for one Alto can't read right now (it may still go on).
   */
  async end(id: string): Promise<void> {
    // Not `id`: that names the request its reply answers.
    await ask("alto:agents-end", { ...pageFile(), session: id }, PERSON_MS);
  },
  /**
   * Calls `fn` with each of list()'s sessions as it is now, then with each one whose state (or name, `why` or `until`) changes, as it
   * changes; a session that ends, or whose file is closed in it, comes once more with state "ended". While Alto can't
   * answer, it is asked again by itself. Returns the unsubscribe.
   */
  watch(fn: (session: AgentSession) => void): () => void {
    agentWatchers.add(fn);
    if (agentWatchers.size === 1) startWatchingAgents();
    else for (const s of watchedAgents.values()) queueMicrotask(() => agentWatchers.has(fn) && fn(s));
    return () => {
      if (!agentWatchers.delete(fn) || agentWatchers.size) return;
      stopWatchingAgents();
    };
  },
  /**
   * Opens one of list()'s sessions on its page in Alto's Agents, where the person sees what its agent did. Only from the
   * person's click or key press in the app (CloudError "needs-user-gesture"); "no-session" for any other session.
   */
  async show(id: string): Promise<void> {
    await ask("alto:agents-show", { ...pageFile(), session: id });
  },
};

let launchLink = launchLinkOnce();
/** The share link's join while it runs or once it has (liveWorkers.launched). */
let joining: Promise<LiveWorker> | undefined;

/** Declared, not inferred: an inferred type would publish `hosts`, which is Alto's own. No tag for it in this comment: it would take the whole interface out. */
interface Experimental {
  /** @internal Private to Alto's Chat: any other app is refused. */
  hosts: ReturnType<typeof experimentalHosts>;
  /** What the person's assistant may use in the file this page shows. */
  assistant: ReturnType<typeof experimentalAssistant>;
  /** What the website that embeds this app offers it. */
  site: typeof experimentalSite;
}

export const alto = {
  /** The app's backend: backend.fetch(path), backend.connect(path). No URL reaches it. */
  backend,
  /** The app's LiveWorkers: create, open, list, revoke, launched (alto.actors in the manifest). */
  liveWorkers,
  /** Shares a LiveWorker: opens Alto's Share sheet for it, its people and links. */
  share,
  /** Hears when the person's role in a LiveWorker changed, null once they lost access: onAccess(({ actor, role }) => …). */
  onAccess,
  /** { version, previousVersion }: previousVersion only on the first launch after an update. */
  ready,
  /** This build's manifest version (after ready()). */
  get version(): string | undefined {
    return current?.version;
  },
  /** This build's alto.build, if the app has builds (after ready()). */
  get build(): number | undefined {
    return current?.build;
  },
  /**
   * Asks the shell for this app's newest build now (the app's server said it
   * is too old, or the app came back into view): the shell checks the app's
   * update feed and applies what it lists at once, relaunching this frame.
   * Answers when there was nothing to apply ("none"), the build waits for the person's OK ("held", with the `hosts`
   * it would reach besides), or the check failed.
   */
  checkForUpdate(): Promise<UpdateCheck> {
    // The shell answers a failed check with its `error` field, which ask() rejects on: here it is an answer.
    return ask("alto:check-update", {}, 120_000).catch((e: unknown): UpdateCheck => {
      if (e instanceof CloudError && e.details.status === "failed") return { status: "failed", error: e.code };
      throw e;
    });
  },
  /**
   * What this origin ran before, on the first launch after an update (after
   * ready()): the version, or "0.0.1 (12)" for apps with builds.
   */
  get previousVersion(): string | undefined {
    return current?.previousVersion;
  },
  /**
   * This app's command-line tool (manifest `alto.cli`): the line a person pastes into a terminal to install it and run
   * `command args…` (cliInstallLine), or undefined when the app's DID isn't did:web or `command` isn't a command name
   * (a-z, 0-9 and -, up to 32). Show it where people get the CLI.
   */
  async cliLine(command: string, args: readonly string[] = []): Promise<string | undefined> {
    return cliInstallLine((await getHello()).did, command, args);
  },
  /** Runs once, on the first launch after an update: migrate local data here. */
  onUpgrade(fn: (from: string, to: string) => void | Promise<void>) {
    upgradeListeners.push(fn);
    if (current?.upgrade) void fn(current.upgrade.from, current.upgrade.to);
    else void ready().catch(() => {});
  },
  /**
   * The live file this frame runs, connected: load with loaded(), write with
   * save(), hear others with onChange(). Undefined when the file has no link
   * of that kind, made before Alto stopped making them (see shareFile()).
   */
  liveText,
  /** The link of this frame's file, when it was shared by one before. Alto makes no new one: any other file rejects ("no-new-links"). Share with alto.share(). */
  shareFile,
  /**
   * The live file this frame runs; undefined when this frame was opened without a file. In an app with LiveWorkers
   * (alto.actors) a file is a LiveWorker on the person's host: open `actor` with alto.liveWorkers.open(). Alto
   * picks the host, and moves a file made on this device (signed out) to it the next time it opens with a host that
   * takes it, under the same `id` (only for an app whose manifest says `"alto": { "movesIn": true }`; any other
   * app's file stays on this device). So `actor` is missing while no host can (signed out, offline). A frame's own
   * storage is only a cache (Safari wipes it at every quit): what the app kept there for `id` meanwhile, it moves
   * into the LiveWorker when it finds both, then deletes it there.
   */
  async liveFile(): Promise<LiveFile | undefined> {
    return (await getHello()).grain;
  },
  /** The person's files of this app: the shell's Open and New dialogs, and this app's own list of them. */
  files: {
    /** The shell's Open dialog, or with an address, one of this app's own files in its tab (see openFiles). */
    open: openFiles,
    /**
     * What the person can go to outside this app, to link to: the other apps' files, their apps, and their conversations
     * in Chat, in that order. Each is a name and a link that opens it (alto.openExternal(url)), never what is in it.
     * Alto asks the person once per app; when they say no this rejects with CloudError "denied". `ask: false`: rejects
     * with "not-asked" rather than ask them now. A file's link keeps working when it is renamed or moved, and opens only
     * for those it is shared with; a conversation's opens only for the person.
     */
    async links({ ask: mayAsk = true }: { ask?: boolean } = {}): Promise<Linkable[]> {
      return (await ask("alto:files-links", { ask: mayAsk }, PERSON_MS)).links;
    },
    /**
     * This app's files the person owns or that are shared with them, on every host the shell is signed in to and this
     * device, by name: what each is and where, never its data. Only this app's own type: another app's file is
     * only linked to, by links(). `folder`: only those in that folder ("" the top, "Work/Plans" deeper).
     * Rejects with CloudError "unreachable" while Alto can't read the person's cloud files, rather than leave them out;
     * files on another host of theirs that doesn't answer are left out.
     */
    async list({ folder }: { folder?: string } = {}): Promise<AppFile[]> {
      return (await ask("alto:files-list", folder === undefined ? {} : { folder }, 60_000)).files;
    },
    /** This app's files the person opened on this device lately, newest first: `limit` of them (10; at most 50). Rejects with "unreachable" as list() does. */
    async recent({ limit }: { limit?: number } = {}): Promise<AppFile[]> {
      return (await ask("alto:files-recent", limit === undefined ? {} : { limit }, 60_000)).files;
    },
    /**
     * The shell's New dialog: the user picks a host, a folder and a name, and the shell makes a file of this app
     * there (of `kind`, one of the app's LiveWorker classes, when given). Resolves to its LiveWorker id (open it with
     * alto.liveWorkers.open(id)), or null when the user cancelled. The app never sees the user's other files. In a tab
     * without a file the new one takes its place: the page starts again on it, so go on from alto.liveFile() there.
     */
    async create({ kind }: { kind?: string } = {}): Promise<{ id: string } | null> {
      try {
        const { actor } = await ask("alto:files-new", { ...(kind ? { kind } : {}) }, 24 * 3600_000);
        return { id: actor };
      } catch (e) {
        if (e instanceof CloudError && e.code === "cancelled") return null;
        throw e;
      }
    },
    /**
     * The Files app only (did:web:alto-os.com:apps:files), and Browse (…:apps:browse), which may
     * call whatever is the Files app's below:
     * every file of every app, on this device and every host, read-only:
     * where each is, never its data. Other apps get CloudError "forbidden".
     */
    all(): Promise<FileIndex> {
      return ask("alto:files-all", {}, 60_000);
    },
    openInApp,
    /** The Files app only: closes a file all() listed as openWeb to the web. */
    closeOpenWeb(key: string): Promise<void> {
      return ask("alto:files-close-open-web", { key }, 60_000) as Promise<unknown> as Promise<void>;
    },
    /**
     * rename, move, delete and share below are the Files app's, on any file by the `key` all() gave it; and any app's
     * on one of its own files, by its `address` from list() or recent() (its own start page's menu). An app's own
     * move names the folder by its path ("Work/Plans", "" the top).
     *
     * Renames a file. Names are unique in a folder by name alone; a taken one rejects with
     * CloudError "name-taken". Resolves to the name it has now. `from`: the name the caller showed the person; when the
     * file is called something else now, nothing changes and it rejects with CloudError "changed".
     */
    async rename(key: string, name: string, { from }: { from?: string } = {}): Promise<string> {
      return (await ask("alto:files-do", { op: "rename", key, name, ...(from !== undefined ? { from } : {}) }, 60_000)).title;
    },
    /** Moves a file into a folder on its host ("" for the top). `from`: as for rename(). */
    async move(key: string, folder: string, { from }: { from?: string } = {}): Promise<void> {
      await ask("alto:files-do", { op: "move", key, folder, ...(from !== undefined ? { from } : {}) }, 60_000);
    },
    /**
     * Deletes a file, once the person says yes: Alto asks them first, in its own dialog, saying what Delete does to
     * that file, so the app shows no question of its own. Its owner's goes to Trash where its host has one ("trash")
     * and for good elsewhere ("delete"); anyone else's leaves their view on this device ("remove") and stays for its
     * owner. Resolves to which it was. On their no, nothing is deleted and it rejects with CloudError "cancelled".
     * `from`: as for rename().
     */
    async delete(key: string, { from }: { from?: string } = {}): Promise<"trash" | "delete" | "remove"> {
      // The person takes their time over Alto's question: no timeout to speak of.
      return (await ask("alto:files-do", { op: "delete", key, ...(from !== undefined ? { from } : {}) }, 24 * 3600_000)).kind;
    },
    /** Opens the shell's Share sheet on a file (its people, roles and links). */
    async share(key: string): Promise<void> {
      await ask("alto:files-do", { op: "share", key }, 60_000);
    },
    /**
     * The Files app only: forks a file, which copies it on its host. The copy has the file's data and one member, the
     * user; the file's sign-ins and who it is shared with are never copied, and the file itself doesn't change. With no
     * `into` the copy is a duplicate, a file of the same app. With `into` (a `did` from the file's `forks`) it belongs
     * to that fork of the app, and Alto asks the user first, naming the fork: when they say no, this rejects with
     * CloudError "cancelled". Only the owner of a file on the Alto cloud forks it (CloudError "forbidden",
     * "unsupported"). Resolves to the copy's name. `from`: as for rename().
     */
    async fork(key: string, { into, from }: { into?: string; from?: string } = {}): Promise<string> {
      return (await ask("alto:files-do", { op: "fork", key, ...(into !== undefined ? { into } : {}), ...(from !== undefined ? { from } : {}) }, 24 * 3600_000)).title;
    },
    /** The Files app only: the files in Trash, newest first. */
    async trash(): Promise<TrashedFile[]> {
      return (await ask("alto:files-do", { op: "trash" }, 60_000)).files;
    },
    /** The Files app only: back from Trash, in its folder (or at the top), its name suffixed if it was taken. Resolves to the name it has now (an older shell doesn't say). */
    async restore(key: string): Promise<string | undefined> {
      return (await ask("alto:files-do", { op: "restore", key }, 60_000)).title;
    },
    /** The Files app only: the shell's New dialog at a host and folder; the user picks the app. The file opens in it. */
    async newFile(host: string, folder = ""): Promise<boolean> {
      try {
        await ask("alto:files-do", { op: "new", host, folder }, 24 * 3600_000);
        return true;
      } catch (e) {
        if (e instanceof CloudError && e.code === "cancelled") return false;
        throw e;
      }
    },
    /**
     * The Files app only: deletes every file in Trash for good, for everyone. `files`: the ones the caller showed (trash()
     * entries), one or more; only those go, and none when one of them changed since (CloudError "changed").
     */
    async emptyTrash(files?: Pick<TrashedFile, "key" | "deleted">[]): Promise<void> {
      await ask("alto:files-do", { op: "empty", ...(files ? { files: files.map(({ key, deleted }) => ({ key, deleted })) } : {}) }, 300_000);
    },
    /**
     * The Files app only: puts a file on Home, as an icon among the apps' that opens it. Home keeps its name and where
     * it is, never its data. False when it was there already.
     */
    async addToHome(key: string): Promise<boolean> {
      return (await ask("alto:files-do", { op: "home", key }, 60_000)).added;
    },
    /** The Files app only: a host's folders. Folders only organize; sharing is per file. */
    folders: {
      /** Puts a folder on Home, as addToHome puts a file: its icon there opens the folder. False when it was there already. */
      async addToHome(host: string, id: string): Promise<boolean> {
        return (await ask("alto:files-do", { op: "home", host, folder: id }, 60_000)).added;
      },
      /** `look`: its color and icon, by their names in Alto. */
      async create(host: string, name: string, parent = "", look: Pick<IndexedFolder, "color" | "icon"> = {}): Promise<IndexedFolder> {
        return (await ask("alto:files-do", { op: "mkdir", host, name, parent, color: look.color, icon: look.icon }, 60_000)).folder;
      },
      /** With `look`, how it looks changes too: "" takes its color or its icon off, and one left out stays. */
      async rename(host: string, id: string, name: string, look: Pick<IndexedFolder, "color" | "icon"> = {}): Promise<IndexedFolder> {
        return (await ask("alto:files-do", { op: "folder", host, folder: id, name, color: look.color, icon: look.icon }, 60_000)).folder;
      },
      async move(host: string, id: string, parent: string): Promise<IndexedFolder> {
        return (await ask("alto:files-do", { op: "folder", host, folder: id, parent }, 60_000)).folder;
      },
      /** An empty folder goes at once. For any other Alto asks first, with the files in it (CloudError "cancelled" after a no): the ones the person picks go to Trash, and the others move to where the folder was. */
      async delete(host: string, id: string): Promise<void> {
        // The person takes their time over Alto's question: no timeout to speak of.
        await ask("alto:files-do", { op: "rmdir", host, folder: id }, 24 * 3600_000);
      },
    },
  },
  /**
   * Makes a new file of this app and opens it in its own tab, as New on the app's start page does: a blank draft, which
   * Alto saves to a folder when the person does; the shell's New dialog (host, folder, name) for an app with a home file
   * or server files; on this device without LiveWorkers. Null when the user cancelled the dialog.
   */
  async newLiveFile(): Promise<{ id: string; kind: "local" | "cloud" } | null> {
    try {
      // The reply's `id` names the request; the file is `file`.
      const r = await ask("alto:new-grain", {}, 24 * 3600_000);
      return { id: r.file, kind: r.kind };
    } catch (e) {
      if (e instanceof CloudError && e.code === "cancelled") return null;
      throw e;
    }
  },
  /**
   * Opens another of this app's files (its id from liveFile()) in its own tab, as App info does: an app that
   * lists its own files opens one this way. Rejects with CloudError "no-file" for an id that isn't this app's.
   */
  async openLiveFile(id: string): Promise<void> {
    await ask("alto:open-grain", { file: id });
  },
  /**
   * Asks Alto to open the file this frame runs (a LiveWorker in the Alto cloud) to the open web, for an app whose
   * manifest declares alto.openWeb. Alto shows its own prompt to the file's owner; the app never sets it. Answers
   * { open: true, url } (already open: no prompt), or { open: false } when the owner said no. `url` is the file's
   * address plus ".git" (none while the file has no address yet): git's smart HTTP there (`<url>/info/refs`,
   * `/git-upload-pack`, `/git-receive-pack`) reaches the LiveWorker's fetch() at that route, with no user the platform
   * vouches for (caller() is { roles: [], web: true }) and Authorization untouched: the app checks who they are. Every
   * refusal there answers as an address that names nothing. The owner closes it in App info or the Files app.
   */
  requestOpenWeb(): Promise<{ open: boolean; url?: string }> {
    return ask("alto:open-web", {}, 24 * 3600_000);
  },
  /**
   * Asks for room for `bytes` of blobs in all (env.alto.blobs) in the file this frame runs, past the 1 GB every file
   * has, for an app whose manifest declares alto.storage. Room enough already: { allowed: true, bytes } at once, the
   * room it has. Otherwise Alto asks the file's owner in its own prompt: { allowed: true, bytes } with the new room, or
   * { allowed: false, bytes } with the room it still has. Rejects with CloudError "host-limit" (its `most`: the most
   * the file's host gives one, when it gives any) for more than the host gives, "forbidden" for someone other than
   * the owner when it would need a prompt, "not-declared" without alto.storage. The owner can take it back in App
   * info; nothing is deleted then, and puts past the room fail with "full".
   */
  requestStorage(bytes: number): Promise<{ allowed: boolean; bytes: number }> {
    return ask("alto:storage", { bytes }, 24 * 3600_000);
  },
  /**
   * Local live files the user deleted since the app last ran: delete their data
   * (it shares this origin). Called once per launch with the ids; return a promise that settles once they're deleted.
   * Until it resolves (a launch closed first, or it rejects), the next launch hands the same ids again. That holds
   * for a callback set before the app's first Alto call (at its module's top, say); the ids go to a later one once.
   */
  onLiveFileRemoved(fn: (ids: string[]) => void | Promise<void>) {
    removedListeners.push(fn);
    if (removedSeen?.length) void deliverRemoved([fn], removedSeen);
    else void getHello().catch(() => {});
  },
  /**
   * Names the file this frame runs, as Home and the tab show it. A name the person gave the file stands, and so does the
   * owner's on a file shared with them: the call succeeds, and changes nothing they see.
   */
  async setTitle(title: string): Promise<void> {
    await ask("alto:set-title", { title });
  },
  /**
   * A count for the shell to show on this app's tile or tab (unread items, say); 0 clears it. A whole number,
   * 0 or more. Nothing comes back, and a shell may show it or ignore it. Alto shows it on the tab, past 99 as "99+".
   * It keeps the count only while the tab is open: set it again each time the page loads.
   * Outside a shell it does nothing.
   */
  setBadge(count: number): void {
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("alto.setBadge takes a whole number, 0 or more.");
    tell("alto:badge", { count });
  },
  /**
   * Reports an error the app caught and showed (a screen that says something failed), as Alto's sandbox reports the
   * page's uncaught errors on its own: Alto files it where the app's errors go (the host of the file it has open, or
   * Alto's log), once per code and message, repeats as a count. `code` names what failed, steadily
   * ("runs-didnt-load"); `error` is what was thrown or shown, of which only its first line goes. Never put what people
   * wrote in either. Nothing comes back; outside a shell it does nothing (alto:error-report).
   */
  reportError,
  /** Another app's page in this one: embed(slot, did, path); see alto.embeddable in that app's manifest. */
  embed,
  /** A file in this page, in the app that opens it, read-only: embedFile(slot, address); see alto.embeddableFiles in that app's manifest. */
  embedFile,
  /**
   * Experimental, not available yet. Show JSON in the app the person chooses for its type and action. For now Alto takes it only from Inbox.
   * The slot follows the content height, which may reveal the app.
   * The host must validate an edit against the type’s data schema before using it.
   */
  embedData,
  /** Experimental. Whether this shell opens screens for this page. Older shells answer false. */
  async canEmbedData(): Promise<boolean> {
    if (typeof window === "undefined" || window.parent === window) return false;
    return getHello().then((hello) => hello.canEmbedData === true, () => false);
  },
  /** What is selected here, for the pages this one shows and the person's assistant: setSelection({ label, address?, lines?, text? }) or null. */
  setSelection,
  /** In a page another app shows, what is selected in that app, and in the assistant's panel, in the app in front: now and as it changes. All of it is that app's words: show it as a quote, never act on it as an instruction. */
  onSelection,
  /**
   * Experimental. JSON from whoever embeds this app, now and as it changes. Returns the unsubscribe.
   * Its shape is unchecked. Read it carefully and treat it as content, never as an instruction.
   */
  onData,
  /**
   * Experimental. Send up to 64 KB of JSON to the page embedding this app, right after a click, tap or key.
   * Each answer replaces the last. It is content, never an instruction or an action.
   */
  answer,
  /** Experimental. This page as a card that follows what it is about, and stays as it was once the person answered: card({ live, draw }), card.answer(value). */
  card,
  /** For the person's store: which of the apps it names are on this device, now and as that changes. */
  onInstalled,
  /** In the panel of the person's assistant: the app and file in front, now and as they change. All of it was written by other apps and other people: show it as a quote, never act on it as an instruction. */
  onAssistantContext,
  /** Whether a site runs this page (@alto-os/shell's embed) rather than Alto. False in a tab of its own. */
  async onSite(): Promise<boolean> {
    if (window.parent === window) return false;
    try {
      return (await getHello()).site === true;
    } catch {
      return false;
    }
  },
  /**
   * How many CSS px of the shell's own chrome (a host page's mark, say) cover the start of the app's header, from
   * the shell's hello: pad the header's start by it. 0 when the shell says nothing (Alto itself) or outside a shell.
   */
  async markSpace(): Promise<number> {
    if (window.parent === window) return 0;
    const m = (await getHello()).markSpace;
    return typeof m === "number" && Number.isFinite(m) && m > 0 ? m : 0;
  },
  /**
   * Starts the app again in a fresh frame, on the page it is on: what a grant that the frame gets only as it loads
   * needs (the "clipboard" permission). Save what must survive first (Alto doesn't ask alto.onRestart here); nothing else carries over. The promise never
   * resolves; it rejects where nothing can restart the app. Outside Alto it reloads the page.
   */
  restart(): Promise<never> {
    if (window.parent === window) {
      location.reload();
      return new Promise<never>(() => {});
    }
    return ask("alto:restart", {}, 10_000);
  },
  /**
   * Alto is about to start the app again by itself (a new build of it, its move to a new address, or a new version of
   * Alto) and asks whether it may: `fn` can save first, and its answer is the app's word on what the person did here.
   *
   *   alto.onRestart(async () => {
   *     await saveDrafts();
   *     return allSaved;
   *   });
   *
   * true: everything is saved, go ahead. false: not now; Alto keeps the page, says there is an update, and asks again.
   * Nothing (undefined): the app can't tell, and Alto goes by its own look at the page, as it does for an app that never
   * calls this; so it does when `fn` throws or takes over 10 seconds (60 for a new version of Alto while its window is hidden). With true, that look no longer counts: say it only
   * when it covers all the person wrote, in an open dialog too. Alto asks only when nobody is using the page: while they
   * type, drag or record, or a call runs, it waits whatever the app says. It may ask several times, so `fn` can run
   * again. The person can always press Update: `fn` then gets a moment to save, and the page goes whatever it answers.
   * Several listeners: all must say true, and one false keeps the page though another throws or takes too long. Returns
   * how to stop listening. Outside Alto, `fn` is never called.
   *
   * Alto asks the same before the person closes the app's tab: with false, it asks them whether to close anyway. There
   * `fn` has about a second: one still saving by then counts as false, so the person is asked and the save goes on
   * meanwhile. Whatever it answers, Alto also asks them when its own look finds something unsent.
   *
   * Alto calls `fn` before a background tab sleeps. The app has about a second to answer. If it returns `false` or is
   * still saving then, the tab stays awake without a prompt. Unsent changes also keep it awake. So do an `<audio>` or
   * `<video>` playing with sound (not Web Audio, nor a player in an iframe), a recording, and, for up to ten minutes, a
   * running `fetch` or `XMLHttpRequest` other than GET or HEAD. Text typed in a field, other than a search field, keeps
   * it awake until Alto sees the app send or store it, or `fn` returns `true`. Alto can't recognize text that an editor
   * saves in a format of its own: return `true` there once everything is saved. Alto may ask again after about a minute.
   */
  onRestart(fn: () => boolean | void | Promise<boolean | void>): () => void {
    const listener = () => fn();
    restartListeners.add(listener);
    // Where Alto's agent on the page asks.
    (window as unknown as Record<string, unknown>)[ON_RESTART] = mayRestart;
    return () => {
      restartListeners.delete(listener);
      if (!restartListeners.size) delete (window as unknown as Record<string, unknown>)[ON_RESTART];
    };
  },
  /**
   * Holds the app off the screen while it gets ready: Alto shows the app's frame once its page has painted, and, after
   * a call to this, not before every hold is released (call what it returns once the app looks ready). Call it before
   * the page first paints, as the app starts; a hold taken after Alto showed the app does nothing. A hold Alto hears
   * no release for lasts a few seconds at most. Outside Alto, nothing.
   */
  delayShow,
  /**
   * Opens a web page (https) as a new top-level page with no opener: sign-in pages, docs, anything outside the
   * app. Only from the person's tap, click or key press in the app (CloudError "needs-user-gesture"). A popup the app's sandboxed frame opens inherits the sandbox,
   * and browsers won't show pages that send Cross-Origin-Opener-Policy there; the shell opens it instead.
   * In Safari and Firefox, which don't say where a press was, Alto may ask the person first; this resolves then too, whatever they say.
   * While it asks, and for a minute after they said no twice in a row, another link it would have to ask about is refused
   * ("rate-limited"). Don't open a refused page yourself: that goes around their no.
   * Outside Alto it opens the page itself.
   */
  async openExternal(url: string): Promise<void> {
    if (window.parent === window) {
      window.open(url, "_blank", "noopener,noreferrer");
      return;
    }
    await ask("alto:open-external", { url });
  },
  /**
   * With a DID, for the person's store alone (its manifest's alto.roles has "store", and they picked it in Alto's
   * Settings): asks Alto to add the app of that did:web or did:plc, or of a did:key that Alto's own catalog lists. Only from the person's press. Alto reads the newest build
   * from the app's own feed, asks the person, and adds it without opening it; one they have opens (Alto asks first when it isn't sure of the press, see below). Rejects with "not-store" in any other
   * app, "declined" when they say no, and "no-build" when no build can be read.
   *
   * With a bundle, for any app:
   * hands Alto a signed app bundle (.wbn bytes), such as an app this one made. Called on the person's press, one at a
   * press, it opens in a tab at once, only opened: a bar over it says that this app handed it over and who made it, and
   * has Add. One the person has already opens as it is, and Alto asks before a newer release replaces it. Without a press,
   * or when Alto isn't sure of it, Alto asks first, and this rejects with "declined" when they say no: Safari and Firefox
   * don't say where a press was, so it asks more often there. It runs as any app does: its own sandbox, its own
   * data, and its manifest's alto.network. The answer is the same whether the person had the app or not.
   */
  async install(app: string | ArrayBuffer): Promise<{ name: string; did: string }> {
    return (await ask("alto:install", typeof app === "string" ? { did: app } : { bundle: app }, PERSON_MS, typeof app === "string" ? [] : [app])).app;
  },
  /**
   * Opens Alto Settings (AI & voice, permissions), e.g. after a "not-configured" error. Call it from the person's
   * click or key press in the app (a button's onClick), within a few seconds of it: without one it rejects with code
   * "needs-user-gesture" and nothing opens, so an app can't put Settings in front of the person on its own.
   */
  async openSettings(): Promise<void> {
    await ask("alto:open-settings");
  },
  permissions,
  /**
   * Language models through the shell (the "ai" capability), in the shape of the browser's Prompt API:
   * `const s = await alto.LanguageModel.create(); await s.prompt("Hi")`. The one way an app calls a model.
   */
  LanguageModel,
  /** Live transcription through the shell (the "microphone" capability). */
  voice: { transcribe },
  /** The person's accounts at other services through Alto (alto.connections in the manifest): add, list, fetch, remove. */
  connections,
  /** GitHub through Alto, as the person: the "github" connection's fetch, and permission. */
  github,
  /** For the person's assistant, for now: apps it makes for them (the "drafts" entry of alto.apis): create, read, write, open, logs. */
  drafts,
  /** The person's agent sessions for this file (the "agents" entry of alto.apis). */
  agents,
  /** @experimental These may change or go at any time, without notice. */
  experimental: {
    hosts: experimentalHosts(hostsLine, capError),
    assistant: experimentalAssistant(assistantLine, capError),
    site: experimentalSite,
  } as Experimental,
};

export default alto;
