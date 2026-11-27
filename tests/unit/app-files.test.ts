// An app's own files (src/lib/app-files.ts, 01-spec/01-app-files.md "List and Recent"): appos.files.list(),
// recent() and open(address) give an app only its own type's files the person can reach, only what they are, and
// open only those.
import { describe, expect, it } from "vitest";
import { appHomeFiles, listOwn, ownAt, ownFiles, recentOwn, standIn } from "../../src/lib/app-files";
import type { HomeFile, HostFolder } from "../../src/lib/files";
import type { AppSummary } from "../../src/lib/apps";
import type { LiveFile } from "../../src/lib/live-files";
import type { LiveWorkerEntry } from "../../src/lib/live-workers/hosts";

const ORIGIN = "https://appos.example";
const app = (id: string, name: string, extension?: string) => ({ id, key: `k${id}`, bundleId: `did:key:z${id}`, name, size: 1, addedAt: 1, ...(extension ? { extension } : {}) }) as AppSummary;
const liveFile = (g: Partial<LiveFile> & Pick<LiveFile, "id" | "app">): LiveFile => ({ did: "", kind: "local", from: "new", createdAt: 1, ...g });
const entry = (id: string, extra: Partial<LiveWorkerEntry> = {}): LiveWorkerEntry => ({ id, name: "Board", role: "owner", ...extra });

const draw = app("draw", "Draw", "board");
const notes = app("notes", "Notes", "md");
const folders: HostFolder[] = [
  { id: "w", host: "cloud", name: "Work", parent: "" },
  { id: "p", host: "cloud", name: "Plans", parent: "w" },
];

/** This device's files: Draw's on the cloud and here, a workspace of two of them, and Notes' in the cloud. */
const liveFiles: LiveFile[] = [
    liveFile({ id: "lf-sketch", app: "draw", kind: "cloud", actor: "cloud-Board-sketch", openedAt: 300 }),
    liveFile({ id: "lf-team", app: "draw", kind: "cloud", actor: "cloud-Board-team", openedAt: 500 }),
    liveFile({ id: "lf-local", app: "draw", title: "Doodle", createdAt: 100 }),
    // Remembered here, but no host lists it now (deleted, or no longer shared).
    liveFile({ id: "lf-gone", app: "draw", kind: "cloud", actor: "cloud-Board-gone", title: "Old", openedAt: 900 }),
    liveFile({ id: "lf-ws", app: "draw", kind: "cloud", actors: ["cloud-Board-sketch", "cloud-Board-team"], title: "Draw workspace", openedAt: 50 }),
    liveFile({ id: "lf-note", app: "notes", kind: "cloud", actor: "cloud-Note-plan", openedAt: 800 }),
];
/** Each file's name, folder and address in the cloud. */
const named = new Map([
  ["cloud-Board-sketch", { title: "Sketch", folder: "p", path: "/ada/Work/Plans/Sketch" }],
  ["cloud-Board-team", { title: "Team board", folder: "theirs", path: "/grace/Team%20board" }],
  ["cloud-Board-q4", { title: "Q4", path: "/ada/Q4" }],
  ["cloud-Note-plan", { title: "Plan", path: "/ada/Plan" }],
]);
/** Both apps' files as the shell loads them for each (loadOwnFiles): what every host lists for the app, then this device's. */
const files: HomeFile[] = [
  ...appHomeFiles(draw, liveFiles, [entry("cloud-Board-sketch", { updated: 1_000 }), entry("cloud-Board-team", { role: "editor", shared: true }), entry("home.example.com-Board-h1"), entry("cloud-Board-q4")], new Set(), named),
  ...appHomeFiles(notes, liveFiles, [entry("cloud-Note-plan", { name: "Note" })], new Set(), named),
];

describe("appos.files.list()", () => {
  it("lists only the app's own type, and only files a host lists for the person or that are on this device", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    expect(listOwn(own).map((f) => [f.name, f.host])).toEqual([
      ["Doodle", "This device"],
      ["Draw", "home.example.com"],
      ["Q4", "appOS cloud"],
      ["Sketch", "appOS cloud"],
      ["Team board", "appOS cloud"],
    ]);
    // Notes' file never; nor the one no host lists any more, nor the workspace.
    expect(JSON.stringify(listOwn(own))).not.toMatch(/Plan"|Old|workspace/);
    expect(listOwn(await ownFiles(notes.bundleId, files, folders, ORIGIN)).map((f) => f.name)).toEqual(["Plan"]);
  });

  it("says only what each is: no data, no LiveWorker or live file id, nothing more than its fields", async () => {
    const all = listOwn(await ownFiles(draw.bundleId, files, folders, ORIGIN));
    for (const f of all) {
      expect(Object.keys(f).every((k) => ["name", "folder", "host", "updatedAt", "openedAt", "shared", "address"].includes(k))).toBe(true);
    }
    const wire = JSON.stringify(all);
    for (const handle of ["cloud-Board-sketch", "cloud-Board-team", "home.example.com-Board-h1", "cloud-Board-q4", "lf-sketch", "lf-team", "lf-local", "Board-"]) {
      expect(wire).not.toContain(handle);
    }
  });

  it("gives each its folder path, address, when it changed and was opened here, and whether it is shared", async () => {
    const byName = new Map(listOwn(await ownFiles(draw.bundleId, files, folders, ORIGIN)).map((f) => [f.name, f]));
    expect(byName.get("Sketch")).toEqual({
      name: "Sketch",
      folder: "Work/Plans",
      host: "appOS cloud",
      updatedAt: 1_000,
      openedAt: 300,
      shared: false,
      address: "https://appos.example/ada/Work/Plans/Sketch.board",
    });
    // Someone else's: in none of the person's folders, shared, at its owner's address.
    expect(byName.get("Team board")).toMatchObject({ folder: "", shared: true, address: "https://appos.example/grace/Team%20board.board" });
    expect(byName.get("Q4")).toMatchObject({ folder: "", shared: false });
    expect(byName.get("Q4")).not.toHaveProperty("openedAt");
    // No address yet: a stand-in.
    expect(byName.get("Doodle")!.address).toMatch(/^appos:file:[A-Za-z0-9_-]{22}$/);
    expect(byName.get("Draw")!.address).toBe(await standIn(draw.bundleId, "home.example.com-Board-h1"));
  });

  it("narrows to one folder: its path, any case and slashes; \"\" is the top", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    expect(listOwn(own, "Work/Plans").map((f) => f.name)).toEqual(["Sketch"]);
    expect(listOwn(own, "/work/plans/").map((f) => f.name)).toEqual(["Sketch"]);
    expect(listOwn(own, "Work").map((f) => f.name)).toEqual([]);
    expect(listOwn(own, "").map((f) => f.name)).toEqual(["Doodle", "Draw", "Q4", "Team board"]);
  });
});

describe("appos.files.recent()", () => {
  it("lists the app's files opened on this device, newest first, up to the limit", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    expect(recentOwn(own).map((f) => [f.name, f.openedAt])).toEqual([
      ["Team board", 500],
      ["Sketch", 300],
      ["Doodle", 100],
    ]);
    expect(recentOwn(own, 1).map((f) => f.name)).toEqual(["Team board"]);
    expect(recentOwn(own, 0).length).toBe(1);
    expect(recentOwn(own, "lots").length).toBe(3);
  });
});

describe("appos.files.open(address)", () => {
  it("finds the app's own file at an address it listed", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    for (const f of listOwn(own)) expect(ownAt(own, f.address)?.title).toBe(f.name);
    expect(ownAt(own, "https://appos.example/ada/Work/Plans/Sketch.board")?.liveWorker).toBe("cloud-Board-sketch");
  });

  it("refuses another app's file, by its address or its stand-in", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    const theirs = listOwn(await ownFiles(notes.bundleId, files, folders, ORIGIN));
    expect(theirs[0].address).toBe("https://appos.example/ada/Plan.md");
    expect(ownAt(own, theirs[0].address)).toBeUndefined();
    expect(ownAt(own, "https://appos.example/ada/Plan")).toBeUndefined();
    expect(ownAt(own, await standIn(notes.bundleId, "cloud-Note-plan"))).toBeUndefined();
    // Even a stand-in made with this app's DID for another app's file names nothing it can reach.
    expect(ownAt(own, await standIn(draw.bundleId, "cloud-Note-plan"))).toBeUndefined();
  });

  it("refuses a file the person can't reach, an id, and anything else", async () => {
    const own = await ownFiles(draw.bundleId, files, folders, ORIGIN);
    // Remembered here, but no host lists it for them now.
    expect(ownAt(own, await standIn(draw.bundleId, "cloud-Board-gone"))).toBeUndefined();
    expect(ownAt(own, "https://appos.example/someone/Secret.board")).toBeUndefined();
    for (const bad of ["cloud-Board-sketch", "lf-sketch", "", undefined, null, 42, { address: "x" }]) expect(ownAt(own, bad)).toBeUndefined();
  });
});
