import { upgradeSheet } from "./update-text.ts";
import { parentOrigin } from "./parent-origin.ts";
import { oauthSnapshot, type OAuthClient, type OAuthState } from "./oauth.ts";
import { CloudError } from "./cloud-error.ts";
import { fromShell, signInRedirect, ask } from "./shell-ask.ts";
import { appName } from "./hello.ts";
import { type Init, errorOf } from "./backend.ts";
import { backend } from "../index.ts";
import { showSheet, liveWorkerPathOf, decideUpgrade, explain } from "./sheets.ts";

// --- LiveWorkers (apps/examples/gallery/api/frame-protocol.md, "Backend & live files")
//
// An actor is one instance of a class the manifest lists in alto.actors,
// with its own state, addressed by an id. The app asks for one; Alto puts
// it on the user's default host (the Alto cloud, or a backend they signed
// in to). The id names that host, so the app keeps it and never needs to know.

export type LiveWorkerRole = "owner" | "editor" | "viewer";

export interface LiveWorkerEntry {
  id: string;
  /** The LiveWorker's class, as alto.actors names it. */
  name: string;
  /** The signed-in user's role in it. */
  role: LiveWorkerRole;
  /** Opens the app on this LiveWorker, for people who hold a role in it. */
  url?: string;
}

export interface LiveWorkerInfo {
  id: string;
  className: string;
  owner: string;
  isOwner: boolean;
  /** The signed-in user's roles here. */
  roles: LiveWorkerRole[];
  /** The owner sees every grant: user → role. */
  grants?: Record<string, "editor" | "viewer">;
  running?: { version: string; build?: number; hash: string };
  /** A newer build a member asked for, waiting for the owner, and the hosts it may reach that the running one may not. */
  pending?: { version: string; build?: number; hash: string; by: string; denied: boolean; reaches?: string[] };
  /**
   * Open to the web (alto.requestOpenWeb()): since when, and `url`, the file's address plus ".git", where git's smart
   * HTTP reaches it from anywhere (no url while the file has no address yet); else null.
   */
  openWeb?: { url?: string; since: number } | null;
  /**
   * Its address (https://<host>/<owner's handle>/<folders>/<name>), for whoever may open it: what a CLI or an agent
   * names the file by (alto.cliLine). It changes when the file is renamed or moved. None while it has none.
   */
  address?: string;
  /**
   * The room its blobs have (LiveWorker.blobs): `bytes` and `blobs` (how many) now, and `most`, the most bytes its
   * host gives one file (alto.requestStorage asks for more, up to it). Null on a host that keeps no blobs.
   */
  storage?: { bytes: number; blobs: number; most: number } | null;
  /**
   * What its host does that one from before didn't: "file-fetch", it takes and makes calls between files of an app
   * (env.alto.files.fetch). Absent on a host from before any.
   */
  features?: string[];
}

/** A person in a LiveWorker, to show: never an email. */
export interface LiveWorkerProfile {
  id: string;
  role: LiveWorkerRole;
  name?: string;
  image?: string;
}

export async function liveWorkerJson<T>(path: string, init: Init = {}): Promise<T> {
  const headers = new Headers(init.headers);
  let body = init.body;
  if (init.json !== undefined) {
    body = JSON.stringify(init.json);
    headers.set("content-type", "application/json");
  }
  const { json: _, ...rest } = init;
  const res = await backend.fetch(path, { ...rest, headers, body });
  if (!res.ok) {
    const err = (await errorOf(res)) ?? new CloudError("error", `Something went wrong (${res.status}). Try again.`, res.status, { path });
    explain(err, liveWorkerPathOf(path));
    throw err;
  }
  return (await res.json()) as T;
}

/** A connection to one LiveWorker: RPC and fetch, each with the user's claims. A socket is backend.connect(`${path}/…`). */
export class LiveWorker {
  readonly path: string;
  /** The signed-in user's roles, as of open(). */
  roles: LiveWorkerRole[] = [];
  readonly id: string;
  constructor(id: string) {
    this.id = id;
    this.path = `/actor/${encodeURIComponent(id)}`;
  }

  /** backend.fetch() to the LiveWorker's own fetch handler, at `sub` under it. Problems the user can act on get the SDK's sheets. */
  async fetch(sub = "/", init: RequestInit = {}): Promise<Response> {
    const res = await backend.fetch(this.path + (sub.startsWith("/") ? sub : `/${sub}`).replace(/^\/$/, ""), init);
    if (!res.ok) {
      const err = await errorOf(res.clone());
      if (err) explain(err, this.path);
    }
    return res;
  }

  /**
   * Experimental. Where this file's sign-in to the provider `client` describes stands, as a snapshot whose shape is the
   * next step (OAuthState): needs-client, signed-out (signIn()) or signed-in. Its actions answer the next snapshot. The
   * calls go to the file's host from this app's origin with its own token, never through Alto's shell; the provider's
   * code goes to the host and on to the file's backend, never to this page. Reading it is for anyone who may call the
   * file; the actions are its owner's. Rejects with a CloudError, "unsupported" on a host without it, or for a client with an `account` on one that keeps a single one.
   */
  async oauth<C extends OAuthClient>(client: C): Promise<OAuthState<C>> {
    const def = { ...client, scopes: [...client.scopes] };
    const call = async (op: string, input?: unknown) => {
      const res = await backend.fetch(`${this.path}/_oauth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ op, client: def, ...(input !== undefined ? { input } : {}) }) });
      if (res.ok) return res.json();
      const err = (await errorOf(res)) ?? new CloudError("error", `The sign-in call failed (${res.status}).`, res.status);
      throw err.code === "not-found" ? new CloudError("unsupported", "This file's host has no sign-in for apps.", res.status) : err;
    };
    return oauthSnapshot<C>({ call, redirect: signInRedirect }, await call("state"), client.account);
  }

  /** Calls a method of the LiveWorker's class. Throws CloudError on failure. */
  async call<T = unknown>(method: string, ...args: unknown[]): Promise<T> {
    return (await liveWorkerJson<{ result: T }>(`${this.path}/_rpc`, { method: "POST", json: { method, args } })).result;
  }

  /**
   * The owner and members to show: [{ id, role, name?, image? }]. `name` and
   * `image` (an https avatar URL) come from each person's assistant-ui
   * account; someone who never signed in to Alto, or hasn't said yes to this app knowing them, has only id and role.
   * An id is the person's in this app alone.
   * The backend reads the same list with env.alto.profiles(). Cloud LiveWorkers only.
   */
  async profiles(): Promise<LiveWorkerProfile[]> {
    return (await liveWorkerJson<{ profiles: LiveWorkerProfile[] }>(`${this.path}/_profiles`)).profiles;
  }

  /** Owner, roles, the build it runs. Shows the owner a newer build a member asked for (Approve / Deny). */
  async info(): Promise<LiveWorkerInfo> {
    const info = await liveWorkerJson<LiveWorkerInfo>(`${this.path}/_info`);
    this.roles = info.roles;
    const p = info.pending;
    if (info.isOwner && p && !p.denied) {
      const decide = (approve: boolean) => decideUpgrade(this.path, approve);
      // The same words as explain()'s sheet for this decision.
      const { title, text } = upgradeSheet(appName, "upgrade-pending", "", {
        canApprove: true,
        running: info.running?.version,
        runningBuild: info.running?.build,
        requested: p.version,
        requestedBuild: p.build,
        reaches: p.reaches,
      });
      showSheet({
        title,
        text,
        dismissable: false,
        actions: [
          { label: "Deny", run: () => decide(false) },
          { label: "Approve", primary: true, run: () => decide(true) },
        ],
      });
    }
    return info;
  }
}

/**
 * Shares LiveWorker `id`: opens Alto's Share sheet for it, the people on it with their role and the link each joined
 * by, and, for its owner, inviting people and the share links (new, copy, revoke). The same sheet for every app;
 * resolves once it is shown. `id` is one of this app's files; with none, it is the file this frame runs, and for one
 * still on this device (nobody signed in, or no host yet) the sheet says it can't be shared yet and offers to sign in.
 * Call it from the person's click or key press in the app, within a few seconds of it: without one it rejects with code
 * "needs-user-gesture" and nothing opens.
 */
export async function share(id?: string): Promise<void> {
  await ask("alto:share-sheet", id ? { actor: id } : {});
}

/**
 * What Alto tells the page when the person's role in a LiveWorker changed: their new role (granted, or changed by
 * its owner), or null once they lost access (revoked, or they left on another device).
 */
export interface AccessChange {
  actor: string;
  role: LiveWorkerRole | null;
}

/**
 * Calls `fn` when Alto finds the signed-in person's role in a LiveWorker
 * changed: an answer from it, to this page's calls, says a role other than
 * the last one did. A role change ends their connections to it: a page
 * holding an event stream hears the new role when it redials, and a page
 * holding only a WebSocket on its next fetch or RPC call. Returns an
 * unsubscribe.
 */
export function onAccess(fn: (change: AccessChange) => void): () => void {
  const origin = parentOrigin();
  const listener = (e: MessageEvent) => {
    if (!fromShell(e, origin)) return;
    const d = e.data as { type?: unknown; actor?: unknown; role?: unknown } | null;
    if (d?.type !== "alto:access" || typeof d.actor !== "string") return;
    fn({ actor: d.actor, role: d.role === "owner" || d.role === "editor" || d.role === "viewer" ? d.role : null });
  };
  addEventListener("message", listener);
  return () => removeEventListener("message", listener);
}
