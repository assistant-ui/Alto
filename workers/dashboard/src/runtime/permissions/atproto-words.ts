// What an app may do with the person's Atmosphere account, in plain words: its atproto scopes
// (packages/app-bundle/src/swbn/manifest.ts AtprotoScope), each permission set it includes as the cloud took it apart
// (workers/cloud/integrations/connections/atproto-sets.ts). The permission prompt, Settings and App info say it.
import { atprotoScope } from "../../../../../packages/app-bundle/src/swbn/manifest";
import type { ExpandedSet } from "../../../../cloud/integrations/connections/atproto-sets";
import { CAPABILITIES } from "./permissions";

/** A service by its DID: did:web's host (its port's ":" spelled out), the DID itself otherwise. Nothing else is decoded. */
const serviceName = (aud: string) => {
  const did = aud.split("#")[0]!;
  const host = did.startsWith("did:web:") ? did.slice("did:web:".length).replace(/%3A/gi, ":") : "";
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? host : did;
};

/** Who publishes a set: its NSID's whole authority, "app.bsky.authFullApp" from bsky.app, never a shorter domain. */
const publisherOf = (nsid: string) => nsid.split(".").slice(0, -1).reverse().join(".");

const BLOB_KINDS: Record<string, string> = { image: "images", audio: "audio", video: "videos", text: "text files" };
const blobWords = (accept: string) => {
  if (accept === "*/*") return "Upload files";
  const [type, sub] = accept.split("/");
  return sub === "*" ? `Upload ${BLOB_KINDS[type!] ?? `${type} files`}` : `Upload ${accept} files`;
};

/** The NSID segments all of `nsids` start with: "app.bsky" of app.bsky.feed.post and app.bsky.actor.profile. */
const sharedStart = (nsids: string[]) => {
  const split = nsids.map((n) => n.split("."));
  const out: string[] = [];
  for (let i = 0; split.every((p) => p.length > i + 1 && p[i] === split[0]![i]); i++) out.push(split[0]![i]!);
  return out;
};

const ACTION_WORDS: Record<string, string> = { create: "add", update: "change", delete: "delete" };
/** "Add, change and delete app.bsky.feed.post, app.bsky.feed.like", or past a few "… 18 kinds of app.bsky records". */
const recordWords = (collections: string[], actions = ["create", "update", "delete"]) => {
  const said = actions.map((a) => ACTION_WORDS[a] ?? a);
  const verbs = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0]!;
  const start = sharedStart(collections);
  const what = collections.length > 4 && start.length ? `${collections.length} kinds of ${start.join(".")} records` : collections.join(", ");
  return `${verbs[0]!.toUpperCase()}${verbs.slice(1)} ${what}`;
};

/** "Use api.bsky.app as you: feed.getTimeline", each method past the authority its methods share, or a count past a few. */
const callWords = (aud: string, lxm: string[]) => {
  const start = Math.min(sharedStart(lxm).length, 2);
  return `Use ${serviceName(aud)} as you: ${lxm.length > 4 ? `${lxm.length} actions` : lxm.map((m) => m.split(".").slice(start).join(".")).join(", ")}`;
};

interface Line {
  key: string;
  text: string;
  /** A permission set's own words, its parts under it. */
  set?: { title?: string; detail?: string; from: string; parts: string[]; left: string[] };
}

/** The lines for `scopes`, each set among them as `sets` took it apart (absent while it loads). */
export function atprotoLines(scopes: readonly string[], sets: Record<string, ExpandedSet>): Line[] {
  const records: string[] = [];
  const blobs: string[] = [];
  const calls = new Map<string, string[]>();
  const lines: Line[] = [];
  for (const s of scopes) {
    const a = atprotoScope(s);
    if (a?.kind === "repo") records.push(a.nsid);
    else if (a?.kind === "blob") blobs.push(a.accept);
    else if (a?.kind === "rpc") calls.set(a.aud, [...(calls.get(a.aud) ?? []), a.nsid]);
    else if (a?.kind === "include") {
      const set = sets[s];
      // One line per set of actions, and per service.
      const byActions = new Map<string, string[]>();
      for (const r of set?.records ?? []) byActions.set(r.actions.join(" "), [...(byActions.get(r.actions.join(" ")) ?? []), ...r.collections]);
      const byService = new Map<string, string[]>();
      for (const c of set?.calls ?? []) byService.set(c.aud, [...(byService.get(c.aud) ?? []), ...c.lxm]);
      const parts = [...[...byActions].map(([actions, collections]) => recordWords(collections, actions.split(" "))), ...[...byService].map(([aud, lxm]) => callWords(aud, lxm))];
      lines.push({ key: s, text: set?.title ?? a.nsid, set: { title: set?.title, detail: set?.detail, from: publisherOf(a.nsid), parts, left: set?.left ?? [] } });
    }
  }
  return [
    ...(records.length ? [{ key: "repo", text: recordWords(records) }] : []),
    ...blobs.map((b) => ({ key: b, text: blobWords(b) })),
    ...[...calls].map(([aud, lxm]) => ({ key: aud, text: callWords(aud, lxm) })),
    ...lines,
  ];
}

/** The prompt's words in one string, for App info: each set by its name and publisher. */
export const atprotoDetail = (scopes: readonly string[]): string =>
  `${CAPABILITIES.atproto.detail} It may: ${atprotoLines(scopes, {}).map((l) => (l.set ? `use ${l.text}, a permission set from ${l.set.from}` : l.text[0]!.toLowerCase() + l.text.slice(1))).join("; ")}.`;
