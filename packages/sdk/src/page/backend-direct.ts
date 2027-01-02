import { parentOrigin } from "./parent-origin.ts";
import { askBroker, callTarget, backendUrlAt, DbatError, directHeaders, directHost, refusedFor, withConnect, type BrokerInfo, type CallTarget, type DirectBackend } from "./dbat.ts";
import { hostOrigin } from "../../../protocol/src/file-host.ts";
import { withKeepalive } from "../../../protocol/src/keepalive.ts";
import { CloudError } from "./cloud-error.ts";
import { originProof, PERSON_MS, ask } from "./shell-ask.ts";
import { type Hello, getHello } from "./hello.ts";
import { liveWorkerPathOf, explain } from "./sheets.ts";
import { reportError } from "./report-error.ts";
import { fetchUntil } from "./own-signal.ts";

/**
 * What this frame keeps per host its own calls reach (by CallTarget.to: a file, "server" or "site"): where that host's
 * broker is, the app's token from it until a minute before it runs out, and the build that host runs for this app.
 */
interface TargetState {
  broker?: Promise<BrokerInfo | undefined>;
  /** The shell's word with no broker on its own host: nobody is signed in (true), or it is something else. A shell from before that word says nothing. */
  signedOut?: boolean;
  kept?: { token: string; until: number };
  /** A token asked for ahead of the first call that needs one (tokenAhead). */
  ahead?: Promise<void>;
  build?: Promise<string>;
  /** The last call's way there, and the build that host said it runs: for a call that can't wait for either (lastCall). */
  last?: DirectBackend;
  hash?: string;
  connect?: Promise<boolean>;
}
const targets = new Map<string, TargetState>();
const stateOf = (t: CallTarget) => {
  let st = targets.get(t.to);
  if (!st) targets.set(t.to, (st = {}));
  return st;
};
/** What names a target to the shell: the file, or the app's server; a site's calls ask nothing of a shell. */
const targetAsk = (t: CallTarget) => ({ to: t.to });

/** Where a call to `path` goes (callTarget), or "no-broker" when there is no host to go to. */
async function targetOf(h: Hello, path: string): Promise<CallTarget> {
  const t = callTarget(h, path, parentOrigin());
  if (!t) throw new CloudError("no-broker", "Alto can't reach this app's data. Sign in and try again.");
  return t;
}

/**
 * Where one of this frame's own calls goes (backend.fetch's data, backend.connect): the host of what it reaches
 * (callTarget), never the page's word for it, with the app's token from that host and the build that host runs.
 * Throws "no-broker" (with the Sign in sheet on the shell's own host) or "wrong-host".
 */
export async function directBackend(h: Hello, path: string): Promise<DirectBackend> {
  const target = await targetOf(h, path);
  let broker = await brokerOf(h, target);
  // A host this Alto couldn't reach (a home server the browser keeps it from, say): "Connect <host>", then once more.
  if (!broker && (await connectedHost(h, target))) {
    stateOf(target).broker = undefined;
    broker = await brokerOf(h, target);
  }
  const to = directHost(target, broker);
  if (!to) {
    // The shell's own host names no broker while nobody is signed in: the same sheet as the shell's. Not when it says
    // that isn't why.
    const { signedOut } = stateOf(target);
    if (signedOut !== false && target.host === hostOrigin(parentOrigin()) && !h.site) explain(new CloudError("signed-out", "Sign in to Alto first.", 401), liveWorkerPathOf(path));
    if (signedOut === false) throw new CloudError("no-broker", "Alto can't reach this app's data right now. Try again.", 0, {}, true);
    throw new CloudError("no-broker", "Alto can't reach this app's data. Sign in and try again.", signedOut ? 401 : 0);
  }
  if ("refused" in to) {
    reportError("dbat-wrong-host");
    throw new CloudError("wrong-host", "The shell named a broker on another host than the one this call goes to, so the app doesn't send it there.");
  }
  const st = stateOf(target);
  const direct: DirectBackend = {
    host: to.host,
    token: async (fresh) => (await dbatToken(fresh, target)).token,
    build: (again) => {
      if (again || !st.build) {
        const asked = ask("alto:dbat-build", { ...targetAsk(target), ...(again ? { again: true } : {}) }, 120_000).then((r) => r.hash);
        asked.then(
          (hash) => void (st.build === asked && (st.hash = hash)),
          () => st.build === asked && (st.build = undefined),
        );
        st.build = asked;
        // The host refused the last one: none is known till it says.
        st.hash = undefined;
      }
      return st.build;
    },
    version: h.version,
    ...(h.build !== undefined ? { buildNumber: h.build } : {}),
    ...(h.embedded?.role === "viewer" ? { cap: "viewer" as const } : {}),
  };
  return (st.last = direct);
}

/** The file at `path` refused the app's token, or lost the build the page runs: the next call to it has another. */
export async function renewed(path: string, what: "token" | "build"): Promise<void> {
  const direct = await directBackend(await getHello(), path);
  await (what === "token" ? direct.token(true) : direct.build(true));
}

/**
 * Sends to the backend path `path` as the page goes, with the token it has. Where it can't for certain, `asEver` sends it
 * as any other call: it has no token that is still good, never heard which build that host runs (asking for either takes
 * time the page hasn't got), or `body` has no room beside what is still on its way (withKeepalive). Also where the host
 * refused that token or build and the page is still there to hear it, as one that was only hidden is.
 * Any other answer is the app's as `answered` gives it (ownAnswer).
 */
export function lastCall(path: string, { method, headers, body, signal }: { method: string; headers: Headers; body?: string; signal?: AbortSignal | null }, asEver: () => Promise<Response>, answered: (res: Response) => Promise<Response>): Promise<Response> {
  const id = /^\/actor\/([^/?#]+)/.exec(path)?.[1];
  const st = id === undefined ? undefined : targets.get(decodeURIComponent(id));
  const url = st?.last && backendUrlAt(st.last.host, path);
  // `until` is a minute before it runs out, for calls that wait; one that goes now has that minute too. The cloud refuses
  // a call that doesn't name its build.
  if (!url || !st.hash || !st.kept || st.kept.until + 60_000 <= Date.now()) return asEver();
  const { token } = st.kept;
  const own = directHeaders(st.last!, headers, token, st.hash);
  return withKeepalive(body ?? "", async (keepalive) => {
    if (!keepalive) return asEver();
    const res = await fetchUntil(url, { method, headers: own, body, keepalive, mode: "cors", credentials: "omit", cache: "no-store", redirect: "error" }, signal);
    const why = await refusedFor(res);
    // Not sent again with the token the host just refused.
    if (why === "token" && st.kept?.token === token) st.kept = undefined;
    return why ? asEver() : answered(res);
  });
}

/**
 * Where the broker of a target's host is: the hello's for the shell's own host (or a site's), else the shell's
 * answer the first time the app needs it (alto:dbat-broker): a host no call needs is never looked up. Undefined
 * when there is none.
 */
async function brokerOf(h: Hello, target: CallTarget): Promise<BrokerInfo | undefined> {
  if (h.site) return h.dbat;
  if (target.host === hostOrigin(parentOrigin()) && h.dbat) return h.dbat;
  const st = stateOf(target);
  const asked = (st.broker ??= ask("alto:dbat-broker", targetAsk(target), 15_000).then(
    (r) => ((st.signedOut = r.signedOut), r.dbat),
    () => ((st.signedOut = undefined), undefined),
  ));
  const info = await asked;
  // None this time: the next call asks again (the shell remembers a host that has none).
  if (!info && st.broker === asked) st.broker = undefined;
  return info;
}

const keepToken = (st: TargetState, got: { token: string; expires_in: number }) => void (st.kept = { token: got.token, until: Date.now() + Math.max(0, got.expires_in - 60) * 1000 });

/** How long that may take: the call that needs the token waits for it, then asks with the broker's whole time. */
const AHEAD_MS = 10_000;
/**
 * Asks for the app's token for the file at `path` while its shell is asked something else about it, so the app's first
 * own call finds it here. On the shell's own host alone, where it asks the person nothing; one that fails is asked for
 * again by the call that needs it, which says why.
 */
export async function tokenAhead(path: string): Promise<void> {
  const h = await getHello();
  const t = callTarget(h, path, parentOrigin());
  if (h.site || !h.dbat || !t || t.host !== hostOrigin(parentOrigin())) return;
  const to = directHost(t, h.dbat);
  const st = stateOf(t);
  if (!to || "refused" in to || st.ahead || st.kept) return;
  const { dbat } = h;
  st.ahead = originProof()
    .then((proof) => askBroker(dbat, proof, AHEAD_MS))
    .then((got) => keepToken(st, got), () => {});
}

/**
 * The app's token from `target`'s host (the frame's own file's when none is named: backend.token()). Its CloudError is
 * `temporary` where asking again may get one: the host couldn't tell for a moment, didn't answer, or is still loading.
 */
export async function dbatToken(fresh = false, target?: CallTarget): Promise<{ token: string; expires_in: number }> {
  const h = await getHello();
  const t = target ?? (await targetOf(h, h.grain?.actor ? `/actor/${encodeURIComponent(h.grain.actor)}/` : "/server/"));
  const st = stateOf(t);
  // The host refused the one kept: a page that goes meanwhile sends nothing with it (lastCall).
  if (fresh) st.kept = undefined;
  else await st.ahead;
  const now = Date.now();
  if (!fresh && st.kept && st.kept.until > now) return { token: st.kept.token, expires_in: Math.floor((st.kept.until - now) / 1000) + 60 };
  const ok = (b: BrokerInfo | undefined) => {
    const to = b && directHost(t, b);
    if (!to) throw new DbatError("no_broker");
    if ("refused" in to) throw new DbatError("wrong_host");
    return b!;
  };
  const proof = await originProof();
  const once = async () => askBroker(ok(await brokerOf(h, t)), proof);
  try {
    // A host that wants the person first: the shell asks them to connect it, then the ask goes again.
    const got = await withConnect(
      once,
      () => connectedHost(h, t),
      async () => {
        st.broker = undefined;
        return once();
      },
    );
    keepToken(st, got);
    return got;
  } catch (e) {
    if (e instanceof DbatError) throw new CloudError(e.code === "no_broker" ? "no-broker" : e.code === "wrong_host" ? "wrong-host" : e.code, e.message, e.code === "no_broker" && st.signedOut ? 401 : 0, {}, e.temporary);
    throw e;
  }
}

/**
 * Whether the shell is the home of what `path` reaches: a personal host's own page framing the app (nomOS's), which
 * serves the app's files itself and carries their calls on its port, as Alto's shell did before DBAT. Such a shell
 * names no broker and doesn't take alto:dbat-broker at all ("unknown", "unsupported"); Alto's shell always takes it,
 * answering none while nobody is signed in (its Sign in sheet then). Only for the shell's own host: a call to a file on
 * another host never goes through the shell.
 */
let shellHome: Promise<boolean> | undefined;
export async function shellIsHome(h: Hello, path: string): Promise<boolean> {
  if (h.site || h.dbat) return false;
  const framedBy = hostOrigin(parentOrigin());
  const target = callTarget(h, path, parentOrigin());
  if (!framedBy || target?.host !== framedBy) return false;
  const asked = (shellHome ??= ask("alto:dbat-broker", targetAsk(target), 15_000).then(
    () => false,
    (e: unknown) => {
      const code = e instanceof CloudError ? e.code : undefined;
      // No answer this time (a timeout): the next call asks again.
      if (code === "timeout" && shellHome === asked) shellHome = undefined;
      return code === "unknown" || code === "unsupported";
    },
  ));
  return asked;
}

/** For a target on another host: the shell's "Connect <host>" (alto:dbat-connect); true once that host hands out tokens. */
async function connectedHost(h: Hello, target: CallTarget): Promise<boolean> {
  if (h.site || target.host === hostOrigin(parentOrigin())) return false;
  const st = stateOf(target);
  const asked = (st.connect ??= ask("alto:dbat-connect", targetAsk(target), PERSON_MS).then(
    (r) => {
      // The host is out of reach (offline, slow), not kept out: the call fails as offline, with no sheet.
      if (r.offline === true) throw new CloudError("unreachable", `${new URL(target.host).host} can't be reached right now.`, 0, {}, true);
      return r.connected === true;
    },
    (e: unknown) => {
      if (e instanceof CloudError && e.code === "unreachable") throw e;
      return false;
    },
  ));
  try {
    return await asked;
  } finally {
    if (st.connect === asked) st.connect = undefined;
  }
}
