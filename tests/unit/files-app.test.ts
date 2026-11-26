// The Files app (apps/files): appos.files.all() grouped by host, then by app.
import { describe, expect, it } from "vitest";
import type { FileIndex, IndexedFile } from "appos-client";
import { fileMeta, groupFiles, hostMeta } from "../../apps/files/src/group";

const file = (f: Partial<IndexedFile> & Pick<IndexedFile, "key" | "host">): IndexedFile => ({
  title: f.key,
  app: { did: "did:key:zNotes", name: "Notes" },
  hostLabel: f.host === "device" ? "This device" : f.host === "cloud" ? "appOS cloud" : f.host,
  location: f.host === "device" ? "This device" : f.host === "cloud" ? "appOS cloud" : f.host,
  ...f,
});

describe("Files app grouping", () => {
  const index: FileIndex = {
    hosts: [
      { id: "device", label: "This device" },
      { id: "cloud", label: "appOS cloud" },
      { id: "home.example.com", label: "home.example.com" },
    ],
    files: [
      file({ key: "n1", host: "device", at: 5 }),
      file({ key: "n2", host: "device", at: 9 }),
      file({ key: "d1", host: "device", app: { did: "did:key:zDraw", name: "Draw", icon: "data:image/svg+xml,x" } }),
      file({ key: "c1", host: "cloud", size: 1024, app: { did: "did:key:zDraw", name: "Draw" } }),
      file({ key: "c2", host: "cloud", size: 512 }),
      file({ key: "x1", host: "work.example.com" }),
    ],
  };
  const hosts = groupFiles(index);

  it("keeps the shell's host order, every host (even empty), then hosts only a file names", () => {
    expect(hosts.map((h) => [h.id, h.count])).toEqual([
      ["device", 3],
      ["cloud", 2],
      ["home.example.com", 0],
      ["work.example.com", 1],
    ]);
    expect(hostMeta(hosts[2])).toBe("0 files");
  });

  it("groups by app (by name), newest file first", () => {
    expect(hosts[0].apps.map((a) => [a.name, a.files.map((f) => f.key)])).toEqual([
      ["Draw", ["d1"]],
      ["Notes", ["n2", "n1"]],
    ]);
    expect(hosts[0].apps[0].icon).toBe("data:image/svg+xml,x");
  });

  it("adds up sizes where hosts report them", () => {
    expect(hosts[0].size).toBeUndefined();
    expect(hosts[1].size).toBe(1536);
    expect(hostMeta(hosts[1])).toBe("2 files · 1.5 KB");
    expect(hosts[1].apps.map((a) => [a.name, a.size])).toEqual([
      ["Draw", 1024],
      ["Notes", 512],
    ]);
  });

  it("says how a file is shared (its host is the section), its size and when it was opened", () => {
    const now = 10 * 3600_000;
    expect(fileMeta(file({ key: "a", host: "device", at: now - 120_000 }), now)).toBe("opened 2m");
    expect(fileMeta(file({ key: "b", host: "cloud", location: "appOS cloud · shared with you", size: 2048 }), now)).toBe("shared with you · 2.0 KB");
    expect(fileMeta(file({ key: "c", host: "device", location: "Workspace on this device · 2 files" }), now)).toBe("Workspace on this device · 2 files");
    expect(fileMeta(file({ key: "d", host: "home.example.com", install: true }), now)).toBe("app not on this device");
    expect(fileMeta(file({ key: "e", host: "cloud", location: "appOS cloud", openWeb: true, size: 1024 }), now)).toBe("open to the web · 1.0 KB");
  });
});
