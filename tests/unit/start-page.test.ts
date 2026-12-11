// A file-based app's start page (src/start, 01-spec/01-app-files.md "Apps and files"): where opening the app goes,
// what the page lists, and how its tab becomes the file picked there.
import { describe, expect, it } from "vitest";
import { fileAppTab } from "../../src/lib/files";
import { START_RECENT, startLists, type AppFile, type Own } from "../../src/lib/app-files";
import { closeTab, getTabs, openTab, replaceTab } from "../../src/lib/tabs";
import { getCanvas, moveWindow, setWindowRect } from "../../src/canvas/store";
import { packFiles } from "../../src/lib/pack";
import { DESCRIPTION_MAX, readManifest } from "../../src/lib/swbn/manifest";
import { isBuiltinId, isStartId, startAppId, startId } from "../../src/terminal/bridge";
import type { HomeFile } from "../../src/lib/files";
import type { LiveFile } from "../../src/lib/live-files";

const liveFile = (id: string, app: string, openedAt?: number): LiveFile => ({ id, app, did: "", kind: "local", from: "new", createdAt: 1, ...(openedAt ? { openedAt } : {}) });

describe("opening a file-based app", () => {
  const files = [liveFile("a1", "a", 100), liveFile("a2", "a", 300), liveFile("b1", "b", 900)];

  it("goes to its start page when none of its files is open", () => {
    expect(fileAppTab("a", files, [])).toBe("start-a");
    // Another app's open file doesn't count.
    expect(fileAppTab("a", files, ["b1"])).toBe("start-a");
  });

  it("goes to its open tab: its start page's, else its file's used last", () => {
    expect(fileAppTab("a", files, ["a1"])).toBe("a1");
    expect(fileAppTab("a", files, ["a1", "a2", "b1"])).toBe("a2");
    expect(fileAppTab("a", files, ["a2", "start-a"])).toBe("start-a");
  });

  it("start page tabs are the shell's, named for their app", () => {
    expect(startId("x1")).toBe("start-x1");
    expect(isStartId("start-x1") && isBuiltinId("start-x1")).toBe(true);
    expect(startAppId("start-x1")).toBe("x1");
    expect(isStartId("x1") || isBuiltinId("x1")).toBe(false);
  });
});

describe("the start page's lists", () => {
  const own = (name: string, extra: Partial<AppFile> = {}, home = false): Own => ({
    entry: { name, folder: "", host: "appOS cloud", shared: false, address: `https://appos.example/ada/${name}`, ...extra },
    file: { key: name, title: name, host: "cloud", ...(home ? { home: true as const } : {}) } as HomeFile,
  });

  it("Recent: opened here, newest first, at most 8; All files: every one by name; the home file first in each", () => {
    const files = [
      own("Zeta", { openedAt: 50 }),
      own("Bakeoff", { openedAt: 10 }, true),
      own("alpha", { openedAt: 90 }),
      own("Never opened"),
      ...Array.from({ length: 9 }, (_, i) => own(`run ${i + 1}`, { openedAt: 20 + i })),
    ];
    const { recent, all } = startLists(files);
    expect(recent).toHaveLength(START_RECENT);
    expect(START_RECENT).toBe(8);
    expect(recent.map((o) => o.entry.name).slice(0, 4)).toEqual(["alpha", "Zeta", "run 9", "run 8"]);
    // The home file wasn't among the 8 newest: Recent leaves it out, All files has it first.
    expect(all.map((o) => o.entry.name).slice(0, 4)).toEqual(["Bakeoff", "alpha", "Never opened", "run 1"]);
    expect(all.map((o) => o.entry.name).at(-1)).toBe("Zeta");
    expect(all).toHaveLength(files.length);

    const lately = startLists([own("sketch", { openedAt: 9 }), own("Board", { openedAt: 1 }, true)]);
    expect(lately.recent.map((o) => o.entry.name)).toEqual(["Board", "sketch"]);
  });

  it("is empty with no files", () => {
    expect(startLists([])).toEqual({ recent: [], all: [] });
  });
});

describe("the tab becomes the file picked there", () => {
  it("in the start page's place among the tabs", () => {
    for (const t of getTabs()) closeTab(t);
    for (const t of ["a1", "start-b", "c1"]) openTab(t);
    replaceTab("start-b", "b7");
    expect(getTabs()).toEqual(["a1", "b7", "c1"]);
  });

  it("a file already open in a tab: the start page closes, and that tab stays where it is", () => {
    for (const t of getTabs()) closeTab(t);
    for (const t of ["b7", "start-b", "c1"]) openTab(t);
    replaceTab("start-b", "b7");
    expect(getTabs()).toEqual(["b7", "c1"]);
  });

  it("in the start page's canvas window", () => {
    const rect = { x: 120, y: 80, w: 640, h: 480 };
    setWindowRect("start-d", rect);
    moveWindow("start-d", "d1");
    expect(getCanvas().windows["start-d"]).toBeUndefined();
    expect(getCanvas().windows.d1).toMatchObject(rect);
    // A file with a window of its own keeps it.
    setWindowRect("start-d", { x: 0, y: 0, w: 300, h: 200 });
    moveWindow("start-d", "d1");
    expect(getCanvas().windows.d1).toMatchObject(rect);
  });
});

describe("the manifest's description", () => {
  const manifest = (description: unknown) =>
    readManifest(packFiles([{ path: "/index.html", body: "<!doctype html><link rel=\"manifest\" href=\"/manifest.webmanifest\">" }, { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Bakeoff", description }) }]));

  it("is one line of text, cut at its limit", () => {
    expect(manifest("Runs a coding agent\n  on a prompt.").description).toBe("Runs a coding agent on a prompt.");
    expect(manifest("x".repeat(DESCRIPTION_MAX + 50)).description).toHaveLength(DESCRIPTION_MAX);
    for (const none of ["", "   ", 3, null, { text: "x" }]) expect(manifest(none).description).toBeUndefined();
  });
});
