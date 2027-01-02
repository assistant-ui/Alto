/**
 * `alto host …`: an agent's host actions on a personal host (the host serves
 * /api/cloud/cli/host/*; no server for it is in this repo). The person approves one sign-in for this machine's agent, in person on the host's own page, for exactly the
 * actions below and no app's files; it is listed with their sign-ins (the host's page and the Accounts page, from the avatar's menu in the header: Manage accounts),
 * where they end it, and the host records each action it takes.
 *
 *   alto host login <host>     the device grant with `scope` naming the actions: prints the link and code, then waits
 *   alto host apps <host>      the apps the host keeps a build of (apps:list)
 *   alto host new <host> <app> [--class <Class>]
 *                               a new file of the app (files:create): an app the host keeps, by its DID or name, or an
 *                               app's signed bundle (a .wbn URL, an install link, or a file), which goes to the host
 *                               first, so a file can be made of an app the host has never run
 *   alto host push <host> <bundle>
 *                               a newer build of an app (files:create, the same POST bundles `new` sends first): a signed
 *                               bundle the host checks as the shell's upload and keeps, making no file; the app's files
 *                               there move to it when Alto opens them
 *   alto host logout <host>    ends the sign-in on the host and forgets it here
 *   alto hosts                 the hosts this machine has a host sign-in for
 *
 * The sign-in is kept as every login of this CLI is (aui-auth/cli, ~/.config/aui/credentials, 0600), in its own file
 * per host, beside any app sign-in on the same host. Nothing here prints a token.
 */
import { existsSync, readFileSync, rmSync, statSync } from "node:fs";
import { defaultCredentialsFile } from "aui-auth/cli";
import { Usage, flag, has, parseArgs } from "./args.ts";
import { callersMistake } from "./exit.ts";
import { SignedOut, approval, discoverIssuer, hostIssuer, isLoopback, keptSignIn, knownHosts, loginCommand, signInFetch } from "./auth.ts";
import { shellWord } from "./shell.ts";
import { signedInSite } from "./site.ts";
import { fetch } from "./fetch.ts";

/** The actions a host sign-in asks for: what `alto host` does, and nothing else. */
const HOST_SCOPES = ["apps:list", "files:create"] as const;
const SCOPE = ["openid", "profile", "offline_access", ...HOST_SCOPES].join(" ");
const ACTIONS = "/api/cloud/cli/host";
const MAX_BUNDLE = 64 * 1024 * 1024;

/** Where a command writes its lines. */
export type Out = { out: (text: string) => void; err: (text: string) => void };

/** A host's origin from what was typed: `home.example.com` or its URL; https, or http on this machine only. */
export function hostOrigin(raw: string | undefined): string {
  if (!raw) throw new Usage("Name the host: alto host <command> <host> (home.example.com).");
  let url: URL;
  try {
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new Usage(`${JSON.stringify(raw).slice(0, 80)} isn't a host.`);
  }
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback(url.href))) throw new Usage("A host is https (http only on this machine).");
  return url.origin;
}

/** The credentials file of a host sign-in: its own, beside the host's app sign-ins. */
const loginFile = (host: string) => defaultCredentialsFile(host, `${host} host`);

/** The host sign-in (aui-auth/cli) for a personal host: the host is its own provider. */
const hostLogin = (host: string, notice?: (line: string) => void) => personalSignIn(host, SCOPE, loginFile(host), notice);

/** A device sign-in on a personal host for host actions (`scope`), kept in `file`. */
export async function personalSignIn(host: string, scope: string, file: string, notice?: (line: string) => void) {
  const issuer = hostIssuer(host) ?? (await discoverIssuer(host, fetch, false));
  if (issuer !== host) throw new Usage(`${host} signs in through ${issuer}. Host actions only work on a personal host, one that signs you in itself (like Alto on a Mac).`);
  return personalLogin(host, scope, file, notice);
}

/** The sign-in `file` keeps, made with the host as its own provider, whoever it names now: what signing out takes. */
const personalLogin = (host: string, scope: string, file: string, notice?: (line: string) => void) =>
  keptSignIn({ issuer: host, clientId: host, app: host, audience: host, scope, file, fetch: signInFetch(host, fetch, undefined, notice) });

/** Ends the sign-in `file` keeps on a personal host: there, and here whatever the host answers. Answers whether it confirmed it. */
export async function endPersonalSignIn(host: string, scope: string, file: string): Promise<boolean> {
  try {
    await personalLogin(host, scope, file).logout();
    return true;
  } catch {
    return false;
  } finally {
    // One that can't be read any more is no sign-in, and goes too.
    rmSync(file, { force: true });
  }
}

/** The hosts with a host sign-in on this machine. */
export const hostSignIns = (): string[] => knownHosts().filter((h) => existsSync(loginFile(h))).sort();

/** Ends the host sign-in on `host`, and says so. Answers whether the host confirmed it. */
export async function endHostSignIn(host: string, io: Out): Promise<boolean> {
  const out = await endPersonalSignIn(host, SCOPE, loginFile(host));
  if (out) io.out(`Signed out of ${host}'s host actions.`);
  else io.err(`${host} didn't confirm the end of this machine's sign-in for host actions. It is gone from this machine; end it on that host too.`);
  return out;
}

export async function hostsCommand(_argv: string[], io: Out): Promise<number> {
  const hosts = hostSignIns();
  io.out(hosts.length ? hosts.join("\n") : "No host sign-ins here. Sign in to one: alto host login <host>.");
  return 0;
}

/** One host action: the device access token with its proof; the host's refusal as an error that says what to do. */
async function call(host: string, method: string, path: string, body: BodyInit | undefined, headers: Record<string, string>): Promise<unknown> {
  const to = `${host}${ACTIONS}${path}`;
  // DPoP and a proof for this very request (a login from before keys: Bearer).
  const auth = await (await hostLogin(host)).headers(method, to);
  if (!auth) throw new SignedOut(host, `Not signed in to ${host} for host actions. Run: alto host login ${shellWord(host)}`);
  const res = await fetch(to, { method, headers: { ...auth, ...headers }, ...(body !== undefined && { body }) });
  return answerOf(host, res, "host");
}

/** A host or the cloud refused a call: its error code, what it said and, when it answered, its HTTP status. */
export class Refused extends Error {
  readonly code: string;
  readonly status?: number;
  constructor(code: string, message: string, status?: number) {
    super(message);
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/**
 * Whether a refusal is the caller's to act on (exit 2) or a failure (exit 1): the Inbox module's rule, the
 * host's answer coded when it named an `error`. One with no status (an answer that made no sense) is a failure.
 */
export const refusedByCaller = (e: Refused) => e.status !== undefined && callersMistake(e.status, !e.code.startsWith("http-"));

/** A host, drive, file or session response. Host actions use their own sign-in. */
export async function answerOf(host: string, res: Response, login?: "host"): Promise<unknown> {
  const answer = (await res.json().catch(() => null)) as { error?: unknown; message?: unknown } | null;
  if (res.status === 401) {
    if (login === "host") throw new SignedOut(host, `${host} no longer takes this sign-in (${typeof answer?.message === "string" ? answer.message : "signed out"}). Run: alto host login ${shellWord(host)}`);
    throw new SignedOut(host, `${host} refused your sign-in. Run: ${loginCommand(host)}`);
  }
  if (!res.ok) {
    const code = typeof answer?.error === "string" ? answer.error : `http-${res.status}`;
    throw new Refused(code, typeof answer?.message === "string" ? answer.message : `${host} answered ${res.status} (${code}).`, res.status);
  }
  return answer;
}

type HostApp = { did: string; version?: string; build?: number; classes: string[]; home?: true };

/** An app's short name, from its DID: `did:web:…:apps:bakeoff` → bakeoff. */
const shortName = (did: string) => did.split(":").pop()!.toLowerCase();

async function hostApps(host: string): Promise<HostApp[]> {
  const answer = (await call(host, "GET", "/apps", undefined, {})) as { apps?: HostApp[] };
  return Array.isArray(answer.apps) ? answer.apps.filter((a) => typeof a?.did === "string" && Array.isArray(a.classes)) : [];
}

/** What `alto host new` was given: an app's bundle to send (a URL or a file), or an app the host keeps. */
export function bundleSource(app: string): { url: string } | { file: string } | undefined {
  if (/^https?:\/\//i.test(app)) {
    const url = new URL(app);
    // Alto's install link (…/?install=/apps/x/x.wbn) names the bundle on its own origin.
    const named = url.searchParams.get("install");
    return { url: named ? new URL(named, url.origin).href : url.href };
  }
  // A bundle file: a .wbn, or a regular file named as a path (./bakeoff); a bare word (bakeoff) is an app's name, even
  // where a folder or file of that name is here.
  if (app.endsWith(".wbn") || (/[\\/]/.test(app) && existsSync(app) && statSync(app).isFile())) return { file: app };
  return undefined;
}

async function readBundle(source: { url: string } | { file: string }): Promise<Uint8Array> {
  if ("file" in source) return new Uint8Array(readFileSync(source.file));
  const res = await fetch(source.url, { redirect: "follow" });
  if (!res.ok) throw new Usage(`${source.url} answered ${res.status}: no bundle there.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.byteLength > MAX_BUNDLE) throw new Usage(`${source.url} is over ${MAX_BUNDLE >> 20} MB.`);
  return bytes;
}

type Made = { id: string; app: string; name: string; home?: true; link: string };

/** A new file of an app on a host (files:create); the bundle goes first when one was given. */
async function newFile(host: string, app: string, options: { className?: string }): Promise<Made> {
  const source = bundleSource(app);
  let did: string;
  let hash: string | undefined;
  if (source) {
    const bytes = await readBundle(source);
    const kept = (await call(host, "POST", "/bundles", bytes as BodyInit, { "content-type": "application/webbundle" })) as { did: string; hash: string };
    did = kept.did;
    hash = kept.hash;
  } else if (app.startsWith("did:")) {
    did = app;
  } else {
    const matches = (await hostApps(host)).filter((a) => shortName(a.did) === app.toLowerCase());
    if (matches.length !== 1)
      throw new Usage(
        matches.length
          ? `Several apps on ${host} are called ${app}: name it by its DID (alto host apps ${shellWord(host)}).`
          : `${host} keeps no app called ${app}. Give its bundle instead (a .wbn URL, an install link or a file), and the host gets it first.`,
      );
    did = matches[0]!.did;
  }
  let made: Omit<Made, "link">;
  try {
    made = (await call(host, "POST", "/files", JSON.stringify({ app: did, ...(options.className && { className: options.className }), ...(hash && { hash }) }), { "content-type": "application/json" })) as Omit<Made, "link">;
  } catch (error) {
    if (error instanceof Refused && error.code === "bundle-unknown") throw new Usage(`${host} has no build of ${did}. Give its bundle instead (a .wbn URL, an install link or a file).`);
    throw error;
  }
  return { ...made, link: `${signedInSite()}/apps/${made.id}` };
}

export const HOST_HELP = `  alto host login <host>         Sign this machine's agent in to a personal host so it can list apps, make files and
                                  send builds: prints the host's approve link and code, then waits for the person to approve it there.
  alto host apps <host> [--json] The apps the host keeps a build of.
  alto host new <host> <app> [--class <Class>] [--json]
                                  A new file of the app on the host, and its link in Alto. <app> is one the host keeps
                                  (its DID or name), or the app's signed bundle (a .wbn URL, an install link or a
                                  file), which goes to the host first.
  alto host push <host> <bundle> [--json]
                                  Send a newer build of an app to the host (a .wbn URL, an install link or a file),
                                  making no file: its files there move to it when Alto opens them.
  alto host logout <host>        End the host sign-in there and forget it here.
  alto hosts                     The hosts this machine has a host sign-in for.`;

/** `alto host <command> …`. */
export async function hostCommand(argv: string[], io: Out): Promise<number> {
  const parsed = parseArgs(argv, ["json"]);
  const [sub, ...args] = parsed._;
  const json = has(parsed, "json");
  switch (sub) {
    case "login": {
      const host = hostOrigin(args[0]);
      await discoverIssuer(host);
      await (await hostLogin(host, io.out)).login((authorization) => {
        const { page, code } = approval(host, authorization);
        io.out(`Open ${page} and approve the code ${code} (list apps, make files, send builds). Waiting…`);
      });
      io.out(`Signed in to ${host}: this machine's agent can list apps, make files and send builds.`);
      return 0;
    }
    case "logout": {
      const host = hostOrigin(args[0]);
      return (await endHostSignIn(host, io)) ? 0 : 1;
    }
    case "apps": {
      const host = hostOrigin(args[0]);
      const apps = await hostApps(host);
      if (json) io.out(JSON.stringify({ apps }));
      else if (!apps.length) io.out(`${host} keeps no app's build yet.`);
      else for (const a of apps) io.out(`${shortName(a.did)}  ${a.did}  ${a.version ?? "?"}${a.build !== undefined ? ` (build ${a.build})` : ""}  ${a.classes.join(", ")}${a.home ? "  home" : ""}`);
      return 0;
    }
    case "new": {
      const host = hostOrigin(args[0]);
      if (!args[1]) throw new Usage("Usage: alto host new <host> <app> [--class <Class>]: the app by its DID or name, or its bundle (a .wbn URL, an install link or a file).");
      if (has(parsed, "class") && !flag(parsed, "class")) throw new Usage("--class takes a value.");
      const className = flag(parsed, "class");
      const made = await newFile(host, args[1], { ...(className && { className }) });
      io.out(json ? JSON.stringify(made) : `Made ${made.id} on ${host}${made.home ? ", its home file there" : ""}. Open it: ${made.link}`);
      return 0;
    }
    case "push": {
      const host = hostOrigin(args[0]);
      const source = args[1] ? bundleSource(args[1]) : undefined;
      if (!source) throw new Usage("Usage: alto host push <host> <bundle>: the app's signed bundle (a .wbn URL, an install link or a file).");
      const kept = (await call(host, "POST", "/bundles", (await readBundle(source)) as BodyInit, { "content-type": "application/webbundle" })) as { did: string; hash: string };
      io.out(json ? JSON.stringify(kept) : `${host} keeps ${kept.did}'s build ${kept.hash.slice(0, 12)}.`);
      return 0;
    }
    default: {
      const known = sub === undefined || sub === "help" || sub === "--help";
      if (!known) io.err(`alto host: no command ${JSON.stringify(sub)}.`);
      io.out(HOST_HELP);
      return known ? 0 : 2;
    }
  }
}
