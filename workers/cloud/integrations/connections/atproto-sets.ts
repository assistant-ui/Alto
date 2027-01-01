// What an app's atproto scopes allow (workers/cloud/integrations/connections/atproto.ts), with each permission set it
// includes ("include:<nsid>") taken apart. A set is a lexicon its namespace's owner publishes
// (https://atproto.com/specs/permission): found through DNS (_lexicon), the owner's DID and a record on their server,
// whose proof the resolver checks. Alto sends its repo and rpc parts and leaves the rest out: blob, account and identity
// parts never belong in a set, and spaces Alto doesn't support yet.
//
// No Workers imports here.
import { IncludeScope, RepoPermission, RpcPermission, ScopePermissions, type LexiconPermissionSet } from "@atproto/oauth-scopes";
import { CompositeDidDocumentResolver, PlcDidDocumentResolver, WebDidDocumentResolver } from "@atcute/identity-resolver";
import { DohJsonLexiconAuthorityResolver, LexiconSchemaResolver } from "@atcute/lexicon-resolver";
import { atprotoScope } from "../../../../packages/app-bundle/src/swbn/manifest";
import { log } from "../../platform/log";
import { Refusal } from "./connections";

/** A set as Alto uses it, for one include (its aud given to the set's rpc parts). */
export interface ExpandedSet {
  /** The set's own words for people, as its publisher wrote them. */
  title?: string;
  detail?: string;
  /** Its parts Alto sends, as scopes ("repo:…", "rpc:…"). */
  scopes: string[];
  /** The same, for people: the collections and what may be done with each, and each service's methods. */
  records: { collections: string[]; actions: string[] }[];
  calls: { aud: string; lxm: string[] }[];
  /** The kinds of its parts Alto leaves out ("space"). */
  left: string[];
}

/** How long a set read stays: the spec's upper bound for a cached set, short enough that a changed set arrives. */
const SET_TTL_MS = 60 * 60_000;
const DOH = "https://cloudflare-dns.com/dns-query";

/** Sets read in this isolate, by NSID: a set is public and the same for everyone. */
const cache = new Map<string, { at: number; set: Promise<{ title?: string; detail?: string; def: LexiconPermissionSet }> }>();

function readSet(nsid: string, f: typeof fetch) {
  const hit = cache.get(nsid);
  if (hit && Date.now() - hit.at < SET_TTL_MS) return hit.set;
  const didDocumentResolver = new CompositeDidDocumentResolver({ methods: { plc: new PlcDidDocumentResolver({ fetch: f }), web: new WebDidDocumentResolver({ fetch: f }) } });
  const set = (async () => {
    const authority = await new DohJsonLexiconAuthorityResolver({ dohUrl: DOH, fetch: f }).resolve(nsid as never);
    const { schema } = await new LexiconSchemaResolver({ didDocumentResolver, fetch: f }).resolve(authority, nsid as never);
    const def = schema.defs.main;
    if (def?.type !== "permission-set") throw new Error(`${nsid} isn't a permission set`);
    return { title: def.title, detail: def.detail, def: def as unknown as LexiconPermissionSet };
  })();
  cache.set(nsid, { at: Date.now(), set });
  // A failure isn't kept: the next call reads again.
  set.catch(() => cache.delete(nsid));
  return set;
}

/** One include, taken apart. Throws "unavailable" when the set can't be read now. */
export async function expandSet(include: string, f: typeof fetch): Promise<ExpandedSet> {
  const scope = IncludeScope.fromString(include);
  if (!scope) throw new Refusal("bad-request", `${include.slice(0, 120)} isn't a permission set.`);
  let read: Awaited<ReturnType<typeof readSet>>;
  try {
    read = await readSet(scope.nsid, f);
  } catch (e) {
    log("atproto-set-unreadable", { nsid: scope.nsid, error: e instanceof Error ? e.message.slice(0, 200) : String(e) });
    throw new Refusal("unavailable", `Alto couldn't read the permission set ${scope.nsid} just now. Try again.`);
  }
  const parts = scope.toPermissions(read.def).filter((p) => p instanceof RepoPermission || p instanceof RpcPermission);
  const left = [...new Set(read.def.permissions.map((p) => p.resource).filter((r) => r !== "repo" && r !== "rpc"))];
  return {
    title: read.title,
    detail: read.detail,
    scopes: parts.map((p) => p.toString()),
    records: parts.flatMap((p) => (p instanceof RepoPermission ? [{ collections: [...p.collection], actions: [...p.action] }] : [])),
    calls: parts.flatMap((p) => (p instanceof RpcPermission ? [{ aud: p.aud, lxm: [...p.lxm] }] : [])),
    left,
  };
}

/** What `scopes` allow together, each include taken apart (expandSet): the permissions, and the scopes they are of. */
export async function permissionsOf(scopes: readonly string[], f: typeof fetch): Promise<{ may: ScopePermissions; scopes: string[] }> {
  const each = (await Promise.all(scopes.map(async (s) => (atprotoScope(s)?.kind === "include" ? (await expandSet(s, f)).scopes : [s])))).flat();
  return { may: new ScopePermissions(each), scopes: each };
}

/** The services `scopes` allow method `lxm` at, "*" for any. */
export const servicesOf = (scopes: readonly string[], lxm: string): string[] =>
  scopes.flatMap((s) => {
    const p = RpcPermission.fromString(s);
    return p && (p.lxm.includes(lxm as never) || p.lxm.includes("*")) ? [p.aud] : [];
  });
