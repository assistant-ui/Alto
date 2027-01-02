// The Agents page's calls (ShellEntry, as the signed-in person), and the same for `alto session` on the CLI's device
// login (/cli/agents/…):
//   GET    /agents                          { sessions: [view], unread?: [id] }  the person's sessions, newest first.
//                                           One that couldn't be read now is as it was last read, with unread: true;
//                                           unread: the ids of those nothing is kept of
//   POST   /agents { name?, tz? }           a new session: { session: view }
//   GET    /agents/<id>                     { session: view }
//   POST   /agents/<id>/end                 ends it (again: its agent is told to stop again): it goes to Trash, and is deleted for good after 30 days
//   POST   /agents/<id>/restore             back from Trash: { session: view }; its agent connects again
//   GET    /agents/<id>/conversation        { host, conversation, hides }: what its agent's conversation is called there, also a
//                                           while after it ended; {} when there is none
//   POST   /agents/hosts/<id>/hide { conversation, signature? } { there }   leaves one out of the person's chat app
//                                           (hidden.ts); there: "taken", "waits", "alto", or why its host didn't
//   GET    /agents/hosts/<id>/ended/<conversation>   { session, provider, folder? }: the session that last ended in it there,
//                                           if an agent may go on in it (POST /agents with `resume`); 404 when Alto knows none
//   DELETE /agents/<id>?deleted=<ms> { hide? }  deletes one in Trash for good, now, if it is there since then, as the person
//                                           saw it (the person, in Alto: never a CLI)
//   PATCH  /agents/<id> { pair: { host, id, as? } | null }    the session on another server that goes with it (the person, in
//                                           Alto: never a CLI)
//   PATCH  /agents/<id> { name?, agentsOpen?, pinned? }  renames it; "Agents can open files" (files.open), on or off;
//                                           pinned to Alto's top bar, or not
//   POST   /agents/<id>/files { app, lw, name?, alias?, role?, access? } | { path, alias?, role?, access? }
//                                           opens one of their files in it (path: its address, for the CLI)
//                                           hear: true (alto.agents.attach): the session is subscribed to all
//                                           its events. One that isn't open opens only with picked: true, as
//                                           the person picked it in Alto
//                                           with: <lw> (the person, in Alto: never a CLI): one the open file <lw> lists; it
//                                           closes with that one
//   GET    /agents/beside?app=&lw=          the files a file of theirs lists beside itself: { files: [{ id, name }] }, on
//                                           whichever hosts, as it says: the page asks each one's own host about it
//   DELETE /agents/<id>/files/<alias>       closes it (a file or a connection)
//   DELETE /agents/<id>/subscriptions/<alias>.<event>   the session no longer hears that event (an agent subscribes: events.subscribe)
//   PATCH  /agents/<id>/files/<alias> { access, was } | { refresh: true } | { readOnly?, off? with was }
//                                           access here and on open: "all", "readOnly" or the selected names. was is the
//                                           page's { at, readOnly, off, selected? } (just off on older pages).
//   POST   /agents/<id>/connections { connection, alias?, access? }  opens one of their connections for agent sessions
//   GET    /agents/<id>/log[?before=|?after=]           the call log, newest first (only theirs: arguments may be private)
//   DELETE /agents/<id>/agents/<grant>      Disconnect: revokes one agent's grant
//   POST   /cli/agents/<id>/grant { device? }  the CLI only: a grant for appos-cli and its refresh token
// and for sessions on the person's Agentbase hosts (agentbase.ts):
//   GET    /agents/hosts                    { hosts: [view], mayAdd }  their hosts, each online or not, with its sessions
//   POST   /agents/hosts { name, platform, account } { id, token, name }  this Mac as a host of `account`, for Alto's app on it: its main process
//                                           asks, on the sign-in in its window, and keeps the token. Never a page: the
//                                           call carries DESKTOP_APP, a header no script in a browser can set
//   DELETE /agents/hosts/<id>               removes one (its daemon stops dialing)
//   POST   /agents/devices { key, passkey? } this browser's key, and the passkey its person confirms starts with: each
//                                           of their hosts is told, so that the code typed there finds it. It adds nothing
//   GET    /agents/hosts/<id>/approvals     { questions, check? }: the starts that wait on a server for the person's yes, for Alto's app on
//                                           their Mac, which may answer them once the server has its key (agentbase.ts)
//   POST   /agents/hosts/<id>/approvals { key, name }  that app's approval key, passed on to the server
//   POST   /agents/<id>/approval            { answer, signature } or { writer, signature }: its answer, or whom it lets write no more
//                                           (each of these carries DESKTOP_APP)
//   GET    /agents/hosts/<id>/watch         a WebSocket that hears {"t":"changed"} each time one of its sessions' state
//                                           changes (agentbase.ts): the shell's alto.agents.watch reads the sessions then
//   GET    /agents/assistant, /agents/hosts/<id>/assistant   the person's chat app reading their agents (assistant-line.ts)
//   POST   /agents { host, provider?, folder?, prompt?, model?, effort?, name?, tz?, open?, id?, signature?, confirmation? }   a new session whose agent the
//                                           host starts (online only). id: the session's, made by who asks, so that
//                                           what they sign (signature, device-key.ts) or allow on the computer names it.
//                                           open { app, lw, role?, conversation?, writes? }: an app's start (alto.agents.start, through the
//                                           shell): that file opens in it first (role at most the person's), the
//                                           session hears all its events, and is the file's (startedBy)
//   POST   /agents { host, resume: { conversation, ended }, prompt, promptId?, model?, effort?, name?, id, signature, confirmation? }
//                                           an agent goes on in a conversation that ended on the host, in the folder and as
//                                           the agent of the session that ended in it. Always signed. `id` is that session,
//                                           which comes back from Trash, or a new one where the host's hello has no `sameId`
//   GET    /agents/<id>/trace?after=<seq>   { rows, more }: its agent's log, the chunks after `after`, to fold here.
//                                           With &app=&lw=, for the page of that file: only of a live session it has open and
//                                           started with `conversation`, and only while the person may open the file
//   POST   /agents/<id>/end                 also stops its agent on its host
// A session on a host starts with agents opening files off. Starting one, every change to one (ending it, messages,
// files) and removing a host take the person's browser session: a CLI's device login (/cli/agents), which any agent on
// any of their machines can use, only reads them, and connects to one whose place is free (/grant: the session decides).
import type { CloudExports } from "../../platform/rpc";
import { randomId } from "../../b64";
import { fail, json } from "../../answers";
import { jsonBody, zone } from "../../runtime/requests";
import { log } from "../../platform/log";
import { formatSecret } from "../../identity/oauth/oauth";
import { DESKTOP_APP } from "../../../../packages/protocol/src/cloud-headers";
import { cleanText } from "../../../../packages/protocol/src/shown-name";
import { SESSION_APP, SESSION_ID, filesBeside, pairOf, sessionLabel, sessionPath, startAsSent, appsOn, tooOld, APP_MESSAGE_MAX, APP_COMMANDS_A_MINUTE } from "./protocol";
import { mayConverse, type FileOf } from "./converse";
import { fileToOpen, type FileAsk } from "./open-file";
import { askBeside } from "./agent-session";
import { lineRoute } from "./assistant-line";
import { isConversation, isSignature } from "./hidden";
import { APPROVER_KEY, COMMAND_MAX, HOST_ID, WATCH_OWNER, WATCH_URL, deleteSession, errorKind, deviceOf, endedSession, hostResumeOf, hostStartOf, hostViews, NO_CONVERSATION, PLACE, keepSession, liveSessions, mayAddHost, proofOf, registerHost, removeHost, trashSession } from "./agentbase";

/** What a file's or connection's PATCH may carry. */
const SWITCHES = new Set(["access", "readOnly", "off", "was", "refresh"]);

/** The file whose app a call is for (?app=&lw=): then it may do only what that file may. */
const fileIn = (q: URLSearchParams): FileOf | undefined => (q.has("app") || q.has("lw") ? { app: q.get("app") ?? "", lw: q.get("lw") ?? "" } : undefined);
/** A command's name, made by the page that signed it. */
const COMMAND_ID = /^[A-Za-z0-9_-]{10,64}$/;

export async function agentsRoute(request: Request, path: string, user: string, cli: boolean, deps: { origin: string; exports: CloudExports; env: { ALTO_HOST_OWNERS?: string; ALTO_ASSISTANT_HOSTS?: string }; signedOut: () => Promise<boolean> }): Promise<Response> {
  const { exports, origin } = deps;
  const ws = exports.Workspace.getByName(user);
  const session = (id: string) => exports.AgentSession.getByName(id);
  /** The person's handle, which a file they open names as who opened it (session.file.opened); none when they have none. */
  const handle = async (): Promise<string | undefined> => ((await exports.Directory.getByName("all").handleOf(user)) as string | null) ?? undefined;
  const line = cli ? undefined : await lineRoute(request, path, user, deps);
  if (line) return line;
  if (path === "/agents/beside" && request.method === "GET") {
    if (cli) return browserOnly();
    const q = new URL(request.url).searchParams;
    const file = await fileToOpen({ app: q.get("app"), lw: q.get("lw") }, user, origin, exports);
    if (!file) return fail("not-found", "Nothing there, or it isn't shared with you.", 404);
    try {
      return json({ files: await filesBeside(file.lw, (message, signal) => askBeside(exports, file, user, message, signal)) });
    } catch {
      return fail("no-answer", `${file.name} didn't say which files belong with it. Try again.`, 502);
    }
  }
  if (path === "/agents/hosts" && request.method === "GET") return json({ hosts: await hostViews(exports, user), mayAdd: mayAddHost(deps.env, user) });
  if (path === "/agents/hosts" && request.method === "POST") {
    if (cli) return browserOnly();
    // What comes back is the host's token, which outlives the person's sign-in: a page, even Alto's own, never gets one.
    if (request.headers.get(DESKTOP_APP) !== "1") return fail("app-only", "Alto's app on the Mac adds it.", 403);
    const body = (await jsonBody(request)) as { name?: unknown; platform?: unknown; account?: unknown } | null;
    // The person said yes to an account by its email, in the app's own dialog; the window may be signed in to another by now.
    if (body?.account !== user) return fail("other-account", "Another account is signed in to Alto now. Try again.", 409);
    return registerHost(deps.env, user, exports, body);
  }
  if (path === "/agents/devices" && request.method === "POST") {
    if (cli) return browserOnly();
    const device = deviceOf((await jsonBody(request)) as Record<string, unknown> | null);
    if (!device) return fail("bad-request", "key is this browser's, and passkey the one it confirms with.", 400);
    const told = await Promise.all((await hostViews(exports, user)).map((h) => exports.AgentbaseHost.getByName(h.id).device(user, device)));
    return json({ told: told.filter(Boolean).length });
  }
  const watch = /^\/agents\/hosts\/([^/]+)\/watch$/.exec(path);
  if (watch && request.method === "GET") {
    if (cli) return browserOnly();
    if (!HOST_ID.test(watch[1]!)) return fail("no-host", "No such host.", 404);
    return exports.AgentbaseHost.getByName(watch[1]).fetch(new Request(WATCH_URL, { headers: { upgrade: request.headers.get("upgrade") ?? "", [WATCH_OWNER]: user } }));
  }
  const hide = /^\/agents\/hosts\/([^/]+)\/hide$/.exec(path);
  if (hide) {
    if (cli) return browserOnly();
    if (request.method !== "POST") return fail("method", "POST.", 405);
    if (!HOST_ID.test(hide[1]!)) return fail("no-host", "No such host.", 404);
    const body = (await jsonBody(request)) as { conversation?: unknown; signature?: unknown } | null;
    if (!isConversation(body?.conversation) || (body.signature !== undefined && !isSignature(body.signature))) return fail("bad-request", "Send { conversation, signature? }.", 400);
    const there = await exports.AgentbaseHost.getByName(hide[1]).hide(user, body.conversation, body.signature);
    return there ? json({ there }) : fail("no-host", "No such host.", 404);
  }
  const endedIn = /^\/agents\/hosts\/([^/]+)\/ended\/([^/]+)$/.exec(path);
  if (endedIn) {
    if (cli) return browserOnly();
    if (request.method !== "GET") return fail("method", "GET.", 405);
    if (!HOST_ID.test(endedIn[1]!) || !isConversation(endedIn[2])) return fail("no-conversation", NO_CONVERSATION, 404);
    const was = await endedSession(exports, user, endedIn[1]!, endedIn[2]);
    return was ? json(was) : fail("no-conversation", NO_CONVERSATION, 404);
  }
  const approvals = /^\/agents\/hosts\/([^/]+)\/approvals$/.exec(path);
  if (approvals) {
    if (cli) return browserOnly();
    if (request.headers.get(DESKTOP_APP) !== "1") return fail("app-only", "Alto's app on the Mac approves starts.", 403);
    if (!HOST_ID.test(approvals[1]!)) return fail("no-host", "No such host.", 404);
    const stub = exports.AgentbaseHost.getByName(approvals[1]);
    if (request.method === "GET") {
      const now = await stub.approvals(user);
      return now ? json(now) : fail("no-host", "No such host.", 404);
    }
    if (request.method !== "POST") return fail("method", "GET or POST.", 405);
    const body = (await jsonBody(request)) as { key?: unknown; name?: unknown } | null;
    if (typeof body?.key !== "string" || !APPROVER_KEY.test(body.key)) return fail("bad-request", "Send { key, name }.", 400);
    return (await stub.offerApprover(user, { key: body.key, name: cleanText(body.name, 60) ?? "A Mac" })) ? json({ sent: true }) : fail("no-host", "No such host.", 404);
  }
  const host = /^\/agents\/hosts\/([^/]+)$/.exec(path);
  if (host && request.method === "DELETE" && cli) return browserOnly();
  if (host && request.method === "DELETE") return (await removeHost(exports, user, host[1]!)) ? json({ removed: true }) : fail("no-host", "No such host.", 404);
  if (path === "/agents") {
    if (request.method === "GET") {
      const { sessions, unread } = await liveSessions(exports, user);
      // `agents: []` on an unread one, whose agents aren't known: a CLI from before Dec 24, 2026 and an Agents page opened
      // before it read the field of every session. Nothing newer goes by it (`unread` says so). Remove that on Jan 24, 2027.
      return json({ sessions: sessions.map((s) => ("unread" in s ? { ...s, agents: [] } : s)), ...(unread.length ? { unread } : {}) });
    }
    if (request.method === "POST") {
      const body = (await jsonBody(request)) as Record<string, unknown> | null;
      const name = cleanText(body?.name, 80) ?? sessionLabel(Date.now(), undefined, zone(body?.tz));
      // On one of their Agentbase hosts: checked, and the host online, before the session is made.
      // Or it goes on in a conversation that ended there (`resume`).
      const goesOn = body?.host === undefined || body.resume === undefined ? undefined : hostResumeOf(body);
      if (typeof goesOn === "string") return fail("bad-request", goesOn, 400);
      const placed = body?.host === undefined ? undefined : goesOn ? { ...goesOn, provider: "", folder: undefined } : hostStartOf(body);
      if (typeof placed === "string") return fail("bad-request", placed, 400);
      const opens = body?.open !== undefined;
      if ((placed || opens) && cli) return browserOnly();
      const asked = (typeof body?.open === "object" && body.open ? body.open : {}) as FileAsk & { conversation?: unknown; writes?: unknown };
      const open = opens ? await fileToOpen({ app: asked.app, lw: asked.lw, name: asked.name, role: asked.role }, user, origin, exports) : undefined;
      if (opens && !open) return fail("not-found", "Nothing there, or it isn't shared with you.", 404);
      const onHost = placed && exports.AgentbaseHost.getByName(placed.host);
      if (placed) {
        const v = await onHost!.view(user);
        if (!v) return fail("no-host", "No such host.", 404);
        if (!v.online) return fail("host-offline", v.refused ? tooOld(v) : `${v.name} is offline: open ${appsOn(v)} on it.`, 409);
      }
      // The agent and the folder of the session that ended in it, as Alto noted them: one it knows nothing of doesn't go on from here.
      const from = goesOn && (await endedSession(exports, user, goesOn.host, goesOn.conversation));
      if (goesOn && !from) return fail("no-conversation", NO_CONVERSATION, 409);
      const id = placed?.id ?? `as_${randomId(16)}`;
      if (goesOn && from && from.session === id) return goOn(id, goesOn, from);
      // Full: ended ones still noted give their places back, else the person ends one. (Undefined from a Workspace on the build before the refusal: noted.)
      if ((await ws.noteSession(id)) === false) {
        const { sessions, unread } = await liveSessions(exports, user);
        const live = sessions.length + unread.length;
        if ((await ws.noteSession(id)) === false) return fail("too-many", `You have ${live} agent sessions open, as many as Alto keeps. End one you no longer need in Alto's Settings, under Agents, then start a new one.`, 409);
      }
      const isNew = placed && !goesOn;
      const startedBy = open && { app: open.app, lw: open.lw, ...(isNew && asked.conversation === true && { conversation: true as const }), ...(isNew && asked.writes === true && { writes: true as const }) };
      const created = await session(id).create({ id, owner: user, name, origin, url: `${origin}${sessionPath(id)}`, ...(placed ? { agentsOpen: false, hosted: true } : {}), ...(startedBy && { startedBy }) });
      // The page's id is a session already (the same start sent twice): that one stays as it is.
      if (!created) return fail("exists", "This start was sent already.", 409);
      /** It never started: nothing of it is anyone's to keep. What couldn't be deleted now is logged, and stays among theirs or is tried again. */
      const unstarted = () => deleteSession(exports, user, id).catch((e: unknown) => log("session-delete-failed", { error: errorKind(e) }));
      // The file it starts from is open, and its agent hears that file, before the agent starts.
      if (open) {
        const opened = await session(id).openFile(user, open, await handle());
        const heard = "error" in opened ? opened : await session(id).hear(user, opened.file.alias);
        if (typeof heard === "object") {
          await unstarted();
          return fail(heard.error, heard.message, heard.status);
        }
      }
      if (placed) {
        const { provider, folder } = from ?? placed;
        await exports.AgentTrace.getByName(id).place({ owner: user, host: placed.host, provider, ...(folder ? { folder } : {}) });
        const started = goesOn && from ? await onHost!.resume(user, { ...goesOn, from: from.session, provider, ...(folder ? { folder } : {}) }) : await onHost!.start(user, { id, ...startAsSent(placed), ...proofOf(placed) });
        if ("error" in started) {
          await unstarted();
          return fail(started.error, started.message, started.status);
        }
        log("agentbase-session-start", { provider, ...(goesOn && { resumed: true }) });
      }
      const made = await session(id).view(user);
      await keepSession(exports, user, made!);
      return json({ session: made }, 201);
    }
    return fail("method", "GET or POST.", 405);
  }
  /** An agent goes on in the session that ended in its conversation, which has its files, switches and subscriptions still. Refused, it is back in Trash. */
  async function goOn(id: string, asked: Exclude<ReturnType<typeof hostResumeOf>, string>, from: NonNullable<Awaited<ReturnType<typeof endedSession>>>): Promise<Response> {
    const onHost = exports.AgentbaseHost.getByName(asked.host);
    const updating = { error: "try-again", message: "Alto is updating: try again in a minute.", status: 503 };
    // The session object may run the build before this for a few minutes after a deploy.
    const back = await session(id).goOn(user).catch(() => undefined);
    if (back === undefined) return fail(updating.error, updating.message, updating.status);
    if (back === "has-agent") return fail(back, "Another agent is connected to this session. Disconnect it on the session's page, then try again.", 409);
    if (back === "full") return fail("too-many", "You have as many agent sessions open as Alto keeps. End one in Alto's Settings, under Agents, then try again.", 409);
    if (!back) return fail("no-conversation", NO_CONVERSATION, 409);
    const { session: _, provider, folder } = from;
    const started = await onHost.resume(user, { ...asked, from: id, provider, ...(folder ? { folder } : {}) }).catch(() => undefined);
    if (!started) {
      // Whether its agent was asked for isn't known: it is stopped.
      await trashSession(exports, user, id).catch((e: unknown) => log("session-end-failed", { error: errorKind(e) }));
      return fail(updating.error, updating.message, updating.status);
    }
    if ("error" in started) {
      // What goOn did is undone, unless another tab's has it there.
      const there = back === "live" ? undefined : await onHost.session(id);
      if (!there || there.failed) {
        if (back === "restored") await session(id).end(user).catch((e: unknown) => log("session-end-failed", { error: errorKind(e) }));
        if (back === "reserved") await session(id).release(user).catch((e: unknown) => log("session-release-failed", { error: errorKind(e) }));
      }
      return fail(started.error, started.message, started.status);
    }
    log("agentbase-session-start", { provider, resumed: true, same: true });
    const made = await session(id).view(user);
    await keepSession(exports, user, made!);
    return json({ session: made }, 201);
  }
  const m = /^\/agents\/([^/]+)(\/.*)?$/.exec(path);
  if (!m || !SESSION_ID.test(m[1]!)) return fail("no-session", "No such session.", 404);
  const id = m[1]!;
  const rest = m[2] ?? "";
  const stub = session(id);
  /** Why the app of `file` may not do that in this session; undefined: it may. */
  const refuses = async (file: FileOf, what: "conversation" | "writes") => {
    const may = await mayConverse(exports, user, id, file, what);
    return may === "gone" ? fail("no-session", "No live session with this file open.", 404) : may === "no" ? fail("forbidden", "The person wasn't asked for that when this file started the session.", 403) : undefined;
  };
  /** What a change answers: the session after it, kept so for when it can't be read (an app that just had its file opened there finds it in the list). */
  const changed = async () => {
    const v = await stub.view(user);
    if (v) await keepSession(exports, user, v);
    return json({ session: v });
  };
  // A session that a host ran an agent in, from the CLI: read only. Whether its place is free, the session says (cliGrant).
  if (cli && rest !== "/grant" && request.method !== "GET" && (await exports.AgentTrace.getByName(id).placement(user))) return browserOnly();
  if (rest === "" && request.method === "GET") {
    // `trace`: it has its agent's log here (/trace), though it may run on no host now.
    const [v, placed] = await Promise.all([stub.view(user), exports.AgentTrace.getByName(id).placement(user)]);
    return v ? json({ session: { ...v, ...(placed ? { trace: true } : {}) } }) : fail("no-session", "No such session.", 404);
  }
  // What its conversation is called on which computer: what the person signs as they delete it.
  if (rest === "/conversation" && request.method === "GET") {
    if (cli) return browserOnly();
    const placed = await exports.AgentTrace.getByName(id).placement(user);
    const its = placed && HOST_ID.test(placed.host) ? await exports.AgentbaseHost.getByName(placed.host).conversationOf(user, id) : null;
    return json(placed && its ? { host: placed.host, ...its } : {});
  }
  if (rest === "" && request.method === "DELETE") {
    if (cli) return fail("shell-only", "Only Alto itself deletes a session for good. Trash keeps it 30 days, then deletes it.", 403);
    const deleted = new URL(request.url).searchParams.get("deleted");
    const hides = ((await jsonBody(request)) as { hide?: unknown } | null)?.hide;
    if (hides !== undefined && !isSignature(hides)) return fail("bad-request", "hide is the person's signature.", 400);
    const purged = await stub.purge(user, { trashed: deleted === null ? undefined : Number(deleted) }, hides, true);
    if (purged === "not-in-trash") return fail("not-in-trash", "This session isn't in Trash, so it wasn't deleted.", 409);
    if (purged === "trashed-again") return fail("trashed-again", "This session went to Trash again since this page read it, so it wasn't deleted for good. Reload and try again.", 409);
    if (purged === "later") return fail("try-again", "Alto couldn't delete all of it just now. It keeps trying by itself, which can take some hours.", 503);
    return purged ? json({ purged: true }) : fail("no-session", "No such session in Trash.", 404);
  }
  if (rest === "/restore" && request.method === "POST") {
    // Else an agent could end the session, put it back without the agent in it and take its place.
    if (cli) return fail("browser-only", "A session is put back in Alto, from Trash.", 403);
    const restored = await stub.restore(user);
    if (restored === "full") return fail("too-many", "You have as many agent sessions open as Alto keeps. End one in Alto's Settings, under Agents, then put this one back.", 409);
    return restored ? await changed() : fail("no-session", "No such session in Trash.", 404);
  }
  if (rest === "" && request.method === "PATCH") {
    const body = (await jsonBody(request)) as { name?: unknown; agentsOpen?: unknown; pinned?: unknown; pair?: unknown } | null;
    if (body?.pair !== undefined) {
      if (cli) return browserOnly();
      const pair = pairOf(body.pair);
      if (pair === undefined) return fail("bad-request", "pair is { host, id }, or null.", 400);
      // The session object may run the build before pairs for a few minutes after a deploy.
      const paired = await stub.setPair(user, pair).catch(() => undefined);
      if (paired === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
      return paired ? await changed() : fail("no-session", "No such session, or it ended.", 404);
    }
    const name = cleanText(body?.name, 80);
    if (!name && typeof body?.agentsOpen !== "boolean" && typeof body?.pinned !== "boolean") return fail("bad-request", "Send { name }, { agentsOpen } or { pinned }.", 400);
    if (name && !(await stub.rename(user, name))) return fail("no-session", "No such session, or it ended.", 404);
    if (typeof body?.agentsOpen === "boolean" && !(await stub.setAgentsOpen(user, body.agentsOpen))) return fail("no-session", "No such session, or it ended.", 404);
    if (typeof body?.pinned === "boolean") {
      // The session object may run the build before pins for a few minutes after a deploy.
      const pinned = await stub.setPinned(user, body.pinned).catch(() => undefined);
      if (pinned === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
      if (!pinned) return fail("no-session", "No such session, or it ended.", 404);
    }
    return await changed();
  }
  if (rest === "/end" && request.method === "POST") {
    const ended = await trashSession(exports, user, id).catch((e: unknown) => log("session-end-failed", { error: errorKind(e) }));
    if (ended === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
    if (!ended) return fail("no-session", "No such session.", 404);
    return json({ ended: true });
  }
  // What a person sends an agent, signed: its computer takes nothing else (agentbase.ts, a hello's `signs`).
  if (rest === "/commands") {
    if (cli) return browserOnly();
    const placed = await exports.AgentTrace.getByName(id).placement(user);
    if (!placed) return fail("no-session", "This session's agent runs on no host of yours.", 404);
    const host = exports.AgentbaseHost.getByName(placed.host);
    if (request.method === "GET") {
      const commands = await host.commandsFor(user, id);
      return commands ? json({ commands }) : fail("no-session", "No such session, or it ended.", 404);
    }
    if (request.method !== "POST") return fail("method", "GET or POST.", 405);
    const body = (await jsonBody(request)) as { command?: unknown; event?: unknown; data?: unknown; signature?: unknown } | null;
    const { command, event, data, signature } = body ?? {};
    if (typeof command !== "string" || !COMMAND_ID.test(command) || typeof event !== "string" || event.length > 40 || typeof signature !== "object" || !signature || JSON.stringify(body).length > COMMAND_MAX) return fail("bad-request", "Send { command, event, data, signature }.", 400);
    const from = fileIn(new URL(request.url).searchParams);
    const { app, text } = (data ?? {}) as { app?: unknown; text?: unknown };
    // An app's comes as its file's, whose access is asked each time: never without (a tab from before could send one again so).
    if (!from && app !== undefined) return fail("bad-request", "An app's message names its file.", 400);
    if (from) {
      const isMessage = event === "message";
      // Its name is in what is signed, and the host tells the agent of it: without one these would be the person's words.
      if (isMessage ? typeof app !== "string" || !app.trim() || typeof text !== "string" || text.length > APP_MESSAGE_MAX : event !== "interrupt") return fail("bad-request", `An app sends an agent its own messages, up to ${APP_MESSAGE_MAX.toLocaleString("en-US")} characters, and interrupts.`, 400);
      const no = await refuses(from, isMessage ? "writes" : "conversation");
      if (no) return no;
    }
    const one = { command, event, data, signature, ...(from && { from }) };
    // The host object may run the build before, or restart, for a few minutes after a deploy: a `place` it didn't finish is none (its constructor).
    const sent = event === PLACE ? await host.place(user, id, one).catch(() => undefined) : await host.command(user, id, one);
    if (sent === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
    if (typeof sent === "object") return fail("shared", `Others can open or write into ${sent.shared.join(", ")}. Close it in this session first.`, 409);
    if (sent === "unsupported") return fail("unsupported", "This agent can't be told yet that an app wrote something.", 409);
    if (sent === "too-fast") return fail("too-many", `An app writes to an agent or stops it ${APP_COMMANDS_A_MINUTE} times a minute at most, together.`, 429);
    if (sent === "taken") return fail("taken", "This session has another command by that id already.", 409);
    if (sent === "full") return fail("too-many", "Too much waits for this host already. Send it again once it is connected.", 409);
    return sent ? json({ sent: true }) : fail("no-session", "No such session, or it ended.", 404);
  }
  if (rest === "/approval" && request.method === "POST") {
    if (cli) return browserOnly();
    if (request.headers.get(DESKTOP_APP) !== "1") return fail("app-only", "Alto's app on the Mac approves starts.", 403);
    const placed = await exports.AgentTrace.getByName(id).placement(user);
    if (!placed) return fail("no-session", "This session's agent runs on no host of yours.", 404);
    const body = (await jsonBody(request)) as { answer?: unknown; writer?: unknown; signature?: unknown } | null;
    const { answer, writer, signature } = body ?? {};
    const said = answer === "start" || answer === "no" ? { answer, signature } as const : typeof writer === "string" && APPROVER_KEY.test(writer) ? { writer, signature } : undefined;
    if (!said || typeof signature !== "object" || !signature || JSON.stringify(signature).length > 4096) return fail("bad-request", "Send { answer, signature } or { writer, signature }.", 400);
    const counted = await exports.AgentbaseHost.getByName(placed.host).approve(user, id, said);
    if (counted === undefined) return fail("no-answer", "The server didn't answer. Look at the session's page.", 504);
    return json({ counted });
  }
  if (rest === "/trace" && request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const file = fileIn(q);
    const no = file && (await refuses(file, "conversation"));
    if (no) return no;
    const after = Number(q.get("after") ?? 0);
    const read = await exports.AgentTrace.getByName(id).read(user, Number.isSafeInteger(after) && after >= 0 ? after : 0);
    return read ? json(read) : fail("no-trace", "This session runs on no host.", 404);
  }
  if (rest === "/grant" && request.method === "POST") {
    if (!cli) return fail("cli-only", "Connect an agent with its own sign-in.", 403);
    const body = (await jsonBody(request)) as { device?: unknown } | null;
    const made = await stub.cliGrant(user, cleanText(body?.device, 80));
    if (!made) return fail("no-session", "No such session, or it ended.", 404);
    if ("error" in made) return fail(made.error, made.message, 409);
    log("session-cli-grant", {});
    return json({ refresh_token: formatSecret({ kind: "rt", app: SESSION_APP, id, grant: made.grant, secret: made.refresh }), url: `${origin}${sessionPath(id)}` });
  }
  // A session object still on the previous build would ignore access and open with every tool on.
  async function checkAccessSupport() {
    const v = await stub.view(user);
    if (!v) return fail("no-session", "No such session.", 404);
    if (!v.toolAccess) return fail("try-again", "Alto is updating. Try again in a minute.", 503);
  }
  if (rest === "/files" && request.method === "POST") {
    const body = (await jsonBody(request)) as (FileAsk & { hear?: unknown; picked?: unknown; with?: unknown; access?: unknown }) | null;
    if (cli && body?.with !== undefined) return browserOnly();
    const input = await fileToOpen(body ?? {}, user, origin, exports);
    if (!input) return fail("not-found", "Nothing there, or it isn't shared with you.", 404);
    if (body?.hear === true) {
      if (body.access !== undefined) return fail("bad-request", "Set tool access on the open file in the session.", 400);
      return attach(input, body.picked === true);
    }
    const unsupported = body?.access !== undefined && await checkAccessSupport();
    if (unsupported) return unsupported;
    const r = await stub.openFile(user, { ...input, access: body?.access, ...(typeof body?.with === "string" ? { with: body.with } : {}) }, await handle());
    if ("error" in r) return fail(r.error, r.message, r.status);
    return await changed();
  }
  /**
   * alto.agents.attach: the file open in the session (as it is, when it is already; else only as the person `picked` it),
   * which is subscribed to all its events. A session object on the build before hear (for a few minutes after a deploy)
   * answers try-again, and a file opened for it closes again.
   */
  async function attach(input: NonNullable<Awaited<ReturnType<typeof fileToOpen>>>, picked: boolean): Promise<Response> {
    const v = await stub.view(user);
    if (!v) return fail("no-session", "No such session.", 404);
    let alias = v.files.find((f) => !f.kind && f.app === input.app && f.lw === input.lw)?.alias;
    const opening = !alias;
    if (!alias) {
      if (!picked) return fail("no-session", "No live session with this file open.", 404);
      const r = await stub.openFile(user, input, await handle());
      if ("error" in r) return fail(r.error, r.message, r.status);
      alias = r.file.alias;
    }
    const heard = await stub.hear(user, alias).catch(() => undefined);
    if (typeof heard !== "boolean" || !heard) {
      if (opening) await stub.closeFile(user, alias);
      if (heard === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
      return heard ? fail(heard.error, heard.message, heard.status) : fail("no-session", "No such session, or it ended.", 404);
    }
    return await changed();
  }
  if (rest === "/connections" && request.method === "POST") {
    const body = (await jsonBody(request)) as { connection?: unknown; alias?: unknown; access?: unknown } | null;
    if (typeof body?.connection !== "string") return fail("bad-request", "Send { connection, alias?, access? }.", 400);
    const unsupported = body.access !== undefined && await checkAccessSupport();
    if (unsupported) return unsupported;
    const r = await stub.openConnection(user, { connection: body.connection, access: body.access, ...(typeof body.alias === "string" && body.alias ? { alias: body.alias } : {}) });
    if ("error" in r) return fail(r.error, r.message, r.status);
    return await changed();
  }
  if (rest === "/log" && request.method === "GET") {
    const q = new URL(request.url).searchParams;
    const before = Number(q.get("before")) || undefined;
    const after = q.has("after") && Number.isSafeInteger(Number(q.get("after"))) ? Number(q.get("after")) : undefined;
    const rows = await stub.log(user, before, after);
    return rows ? json({ calls: rows }) : fail("no-session", "No such session.", 404);
  }
  const file = /^\/files\/([^/]+)$/.exec(rest);
  if (file && request.method === "PATCH") {
    const body = await jsonBody(request);
    if (!body || typeof body !== "object" || Array.isArray(body)) return fail("bad-request", "Send the tool settings as an object.", 400);
    // One it doesn't know is refused, never answered as if it was done.
    const unknown = Object.keys(body).find((k) => !SWITCHES.has(k));
    if (unknown !== undefined) return fail("bad-request", `No switch "${unknown}".`, 400);
    const unsupported = "access" in body && await checkAccessSupport();
    if (unsupported) return unsupported;
    const r = await stub.setSwitches(user, decodeURIComponent(file[1]!), body);
    if (typeof r === "object") return fail(r.error, r.message, r.status);
    return r ? await changed() : fail("not-open", "Nothing is open under that alias.", 404);
  }
  const subscription = /^\/subscriptions\/([^/]+)$/.exec(rest);
  if (subscription && request.method === "DELETE") {
    // The session object may run the build before subscriptions for a few minutes after a deploy.
    const ended = await stub.unsubscribe(user, decodeURIComponent(subscription[1]!)).catch(() => undefined);
    if (ended === undefined) return fail("try-again", "Alto is updating: try again in a minute.", 503);
    return ended ? await changed() : fail("not-subscribed", "This session doesn't hear that event.", 404);
  }
  if (file && request.method === "DELETE") return (await stub.closeFile(user, decodeURIComponent(file[1]!))) ? await changed() : fail("not-open", "No file is open under that alias.", 404);
  const agent = /^\/agents\/([^/]+)$/.exec(rest);
  if (agent && cli) return fail("browser-only", "Disconnect an agent in Alto, on the session's page.", 403);
  if (agent && request.method === "DELETE") return (await stub.disconnect(user, agent[1]!)) ? await changed() : fail("no-agent", "No such agent.", 404);
  return fail("not-found", "No such call.", 404);
}

const browserOnly = () => fail("browser-only", "Your hosts and their sessions are changed in a browser, in Alto's Settings, under Agents, not with a CLI's sign-in.", 403);
