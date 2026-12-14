// Forking a file: POST /actor/<id>/_fork (experimental). A copy, never a move: the file forked from is not changed.
//
//   {}                             a duplicate under the same app
//   { app: "<DID>", hash: "<h>" }  a copy that belongs to another app, a fork of this one, on its build <h>
//   { app?, fork: "<id>" }         goes on with a copy the call before started (answered 202 { fork })
//
// Only the file's owner, and only from appOS's own page (never an app, a CLI or an agent): a file's data can hold
// more than its app shows a viewer or an editor, and a page other than the host's must not hand a file to code it
// picked. For a copy into another app, the host's page asks the owner first, naming that app.
//
// What a fork gets: the file's database and its blobs, with the room for blobs its owner gave it. What it never gets:
// the vault (the file's sign-ins, _appos_oauth; what the app sealed is copied as bytes that only the same app's key
// opens), who the file is shared with, its links and invites, its place on the open web and its webhook URL, its
// schedules, the agents allowed on it and its connections. It has one member, its owner.
import type { Deployed } from "./deploy";

/** What a _fork call asks for, as its body says it. */
export interface ForkAsk {
  /** The app the copy belongs to; absent, the file's own (a duplicate). */
  app?: string;
  /** For another app: the build of it the copy starts on (SHA-512 of its .wbn, hex), already on this host. */
  hash?: string;
  /** A copy under way, as the call that started it answered: this call goes on with it. */
  fork?: string;
}

export function forkAsk(body: unknown): ForkAsk | undefined {
  if (body === null || body === undefined) return {};
  if (typeof body !== "object" || Array.isArray(body)) return undefined;
  const b = body as Record<string, unknown>;
  for (const k of ["app", "hash", "fork"] as const) if (b[k] !== undefined && typeof b[k] !== "string") return undefined;
  return { ...(b.app ? { app: b.app as string } : {}), ...(b.hash ? { hash: b.hash as string } : {}), ...(b.fork ? { fork: b.fork as string } : {}) };
}

type Refusal = { code: string; message: string; status: number };

/** Who may fork a file at all: its owner, from appOS's own page. */
export function forkCaller(method: string, who: { isOwner: boolean; shell?: true; via?: string; agent?: unknown }): Refusal | undefined {
  if (method !== "POST") return { code: "method", message: "POST.", status: 405 };
  if (!who.isOwner) return { code: "forbidden", message: "Only the file's owner can fork it.", status: 403 };
  if (!who.shell || who.via || who.agent) return { code: "shell-only", message: "A file is forked in appOS itself, once its owner says yes.", status: 403 };
  return undefined;
}

/**
 * Whether a file of `app`, of class `className`, may be copied into the app whose build is `target`: the same app (a
 * duplicate), or one whose heritage names `app` and that has the file's class. Heritage is anyone's to write, so this
 * only keeps a copy among an app and what says it is its fork; the owner's yes on the host's page is what allows it.
 */
export function forkTarget(app: string, className: string, target: Pick<Deployed, "did" | "heritage" | "backend">): Refusal | undefined {
  if (target.did !== app && !target.heritage?.some((h) => h.did === app)) {
    return { code: "not-a-fork", message: "A file can be forked only into its own app or a fork of it.", status: 409 };
  }
  if (!target.backend?.classes.includes(className)) return { code: "no-class", message: `That app's backend has no class ${className}.`, status: 409 };
  return undefined;
}
