// The Files app (apps/files): appos.files.all() as hosts, then a host's folders and files.
import { describe, expect, it } from "vitest";
import type { FileIndex, IndexedFile } from "@assistant-ui/appos";
import { fileMeta, hostMeta, hostTiles, itemsIn, moveTargets, ownsFile, pathTo } from "../../apps/files/src/group";

const file = (f: Partial<IndexedFile> & Pick<IndexedFile, "key" | "host">): IndexedFile => ({
  title: f.key,
  app: { did: "did:key:zNotes", name: "Notes" },
  hostLabel: f.host === "device" ? "This device" : f.host === "cloud" ? "appOS cloud" : f.host,
  location: f.host === "device" ? "This device" : f.host === "cloud" ? "appOS cloud" : f.host,
  ...f,
});

describe("Files: hosts", () => {
  const index: FileIndex = {
    hosts: [
      { id: "device", label: "This device" },
      { id: "cloud", label: "appOS cloud", folders: true, trash: true },
      { id: "home.example.com", label: "home.example.com" },
    ],
    folders: [],
    files: [
      file({ key: "n1", host: "device", at: 5 }),
      file({ key: "n2", host: "device", at: 9 }),
      file({ key: "c1", host: "cloud", size: 1024 }),
      file({ key: "c2", host: "cloud", size: 512 }),
      file({ key: "x1", host: "work.example.com" }),
    ],
  };

  it("lists every host in the shell's order (empty ones too), then hosts only a file names, with what each keeps", () => {
    const tiles = hostTiles(index);
    expect(tiles.map((h) => [h.id, h.count, h.folders, h.trash])).toEqual([
      ["device", 2, false, false],
      ["cloud", 2, true, true],
      ["home.example.com", 0, false, false],
      ["work.example.com", 1, false, false],
    ]);
    expect(hostMeta(tiles[1])).toBe("2 files · 1.5 KB");
    expect(hostMeta(tiles[2])).toBe("0 files");
  });
});

describe("Files: a host's folders", () => {
  const index: FileIndex = {
    hosts: [{ id: "cloud", label: "appOS cloud", folders: true, trash: true }],
    folders: [
      { id: "w", host: "cloud", name: "Work", parent: "" },
      { id: "p", host: "cloud", name: "plans", parent: "w" },
      { id: "a", host: "cloud", name: "Archive", parent: "" },
      { id: "x", host: "other", name: "Elsewhere", parent: "" },
    ],
    files: [
      file({ key: "f10", host: "cloud", title: "Sketch 10", role: "owner", at: 1 }),
      file({ key: "f2", host: "cloud", title: "sketch 2", role: "owner", at: 3 }),
      file({ key: "q", host: "cloud", title: "Q4", role: "owner", folder: "p" }),
      // Someone else's: its folder is theirs, so it's at the top here.
      file({ key: "s", host: "cloud", title: "Board", role: "editor", folder: "theirs", shared: true }),
    ],
  };

  it("shows one folder's folders, then its files, by name (numbers in order) or by date", () => {
    const top = itemsIn(index, "cloud", "");
    expect(top.folders.map((f) => f.name)).toEqual(["Archive", "Work"]);
    expect(top.files.map((f) => f.title)).toEqual(["Board", "sketch 2", "Sketch 10"]);
    expect(itemsIn(index, "cloud", "", "date").files.map((f) => f.key)).toEqual(["f2", "f10", "s"]);
    expect(itemsIn(index, "cloud", "w")).toMatchObject({ folders: [{ id: "p" }], files: [] });
    expect(itemsIn(index, "cloud", "p").files.map((f) => f.key)).toEqual(["q"]);
  });

  it("builds the path for breadcrumbs, and where something may move (never into itself)", () => {
    expect(pathTo(index, "cloud", "p").map((f) => f.name)).toEqual(["Work", "plans"]);
    expect(pathTo(index, "cloud", "")).toEqual([]);
    expect(moveTargets(index, "cloud").map((t) => t.path)).toEqual(["Top level", "Archive", "Work", "Work / plans"]);
    expect(moveTargets(index, "cloud", "w").map((t) => t.path)).toEqual(["Top level", "Archive"]);
  });

  it("lets only the owner rename and move, on a host that keeps names", () => {
    expect(ownsFile(index, index.files[0])).toBe(true);
    expect(ownsFile(index, index.files[3])).toBe(false);
    expect(ownsFile({ ...index, hosts: [{ id: "cloud", label: "appOS cloud" }] }, index.files[0])).toBe(false);
  });

  it("says how a file is shared (its host is the view), its size and when it was opened", () => {
    const now = 10 * 3600_000;
    expect(fileMeta(file({ key: "a", host: "device", at: now - 120_000 }), now)).toBe("opened 2m");
    expect(fileMeta(file({ key: "b", host: "cloud", location: "appOS cloud · shared with you", size: 2048 }), now)).toBe("shared with you · 2.0 KB");
    expect(fileMeta(file({ key: "c", host: "device", location: "Workspace on this device · 2 files" }), now)).toBe("Workspace on this device · 2 files");
    expect(fileMeta(file({ key: "d", host: "home.example.com", install: true }), now)).toBe("app not on this device");
    expect(fileMeta(file({ key: "e", host: "cloud", location: "appOS cloud", openWeb: true, size: 1024 }), now)).toBe("open to the web · 1.0 KB");
  });
});
