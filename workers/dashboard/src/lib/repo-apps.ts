// The repository's apps /dev/run lists on the dev server (a few of apps/: scripts/dev/relay.ts REPO_SHOWN), run from
// their source in dev mode by the dev relay (`alto dev`), which builds one again on every change to its folder. A
// production build has no repository: there the list is empty.
const BASE = "/__alto/relay";

export interface RepoApp {
  /** Its folder in apps/. */
  dir: string;
  name: string;
  description?: string;
  /** Its icon, as a data URL. */
  icon?: string;
}

let token: Promise<string> | undefined;
const relayToken = () =>
  (token ??= fetch(`${BASE}/token`).then(async (res) => {
    if (!res.ok) throw new Error("The dev server didn't answer.");
    return ((await res.json()) as { token: string }).token;
  }));
const relay = async (path: string, init?: RequestInit) => fetch(`${BASE}${path}`, { ...init, headers: { authorization: `Bearer ${await relayToken()}` } });

export async function listRepoApps(): Promise<RepoApp[]> {
  if (!import.meta.env.DEV) return [];
  const res = await relay("/repo-apps");
  if (!res.ok) throw new Error(`Couldn't list the repository's apps (${res.status}).`);
  return ((await res.json()) as { apps: RepoApp[] }).apps;
}

/**
 * Runs apps/<dir> from its source: the dev server runs `alto dev` on it (the first build takes a while), and answers
 * the dev link it prints, a path on this dev server (/dev/run#<port>.<key>, pages/dev-run.tsx).
 */
export async function runRepoApp(dir: string): Promise<string> {
  const res = await relay(`/repo-apps/${dir}`, { method: "POST" });
  const out = (await res.json()) as { link?: string; message?: string };
  if (!res.ok || !out.link) throw new Error(out.message ?? `The dev server answered ${res.status}.`);
  const link = new URL(out.link);
  return link.pathname + link.hash;
}
