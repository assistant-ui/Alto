// What the Files app shows: appos.files.all() grouped by host (this device
// first, then the appOS cloud and each saved host, in the shell's order),
// then by app (by name), newest file first. Hosts with no files stay listed,
// so the user sees every place their data could be.
import type { FileIndex, IndexedFile } from "appos-client";

export interface AppGroup {
  did: string;
  name: string;
  icon?: string;
  files: IndexedFile[];
  /** The files' total size, when any of them reports one. */
  size?: number;
}

export interface HostGroup {
  id: string;
  label: string;
  count: number;
  size?: number;
  apps: AppGroup[];
}

const total = (files: IndexedFile[]) =>
  files.some((f) => f.size !== undefined) ? files.reduce((n, f) => n + (f.size ?? 0), 0) : undefined;

export function groupFiles(index: FileIndex): HostGroup[] {
  const hosts = [...index.hosts];
  for (const f of index.files) if (!hosts.some((h) => h.id === f.host)) hosts.push({ id: f.host, label: f.hostLabel });
  return hosts.map((h) => {
    const mine = index.files.filter((f) => f.host === h.id);
    const byApp = new Map<string, IndexedFile[]>();
    for (const f of mine) byApp.set(f.app.did, [...(byApp.get(f.app.did) ?? []), f]);
    const apps = [...byApp.values()]
      .map((files): AppGroup => {
        const sorted = [...files].sort((a, b) => (b.at ?? 0) - (a.at ?? 0) || a.title.localeCompare(b.title));
        const size = total(sorted);
        const { did, name, icon } = sorted[0]!.app;
        return { did, name, ...(icon ? { icon } : {}), files: sorted, ...(size !== undefined ? { size } : {}) };
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.did.localeCompare(b.did));
    const size = total(mine);
    return { id: h.id, label: h.label, count: mine.length, ...(size !== undefined ? { size } : {}), apps };
  });
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** How long ago, tersely: "now", "5m", "3h", "2d", or a date. */
export function ago(t: number, now = Date.now()): string {
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  if (s < 7 * 86400) return `${Math.floor(s / 86400)}d`;
  return new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** A file's line under its title: how it's shared (the host is its section), its size and when it was opened. */
export function fileMeta(f: IndexedFile, now = Date.now()): string {
  const where = f.location.startsWith(`${f.hostLabel} · `) ? f.location.slice(f.hostLabel.length + 3) : f.location === f.hostLabel ? "" : f.location;
  return [where, f.openWeb && "open to the web", f.size !== undefined && formatSize(f.size), f.at !== undefined && `opened ${ago(f.at, now)}`, f.install && "app not on this device"]
    .filter(Boolean)
    .join(" · ");
}

/** A host's line: how many files, and their size when known. */
export function hostMeta(h: Pick<HostGroup, "count" | "size">): string {
  return [`${h.count} ${h.count === 1 ? "file" : "files"}`, h.size !== undefined && formatSize(h.size)].filter(Boolean).join(" · ");
}
