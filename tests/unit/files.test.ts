// Home's files (src/lib/files.ts, 01-spec/01-app-files.md): the list over
// every host and this device, the home rule, and appos.home.
import { describe, expect, it } from "vitest";
import { packFiles } from "../../src/lib/pack";
import { readManifest } from "../../src/lib/swbn/manifest";
import { createLiveWorker, registerLiveWorkerHost, setDefaultLiveWorkerHost, type LiveWorkerEntry, type LiveWorkerHost, type CloudSide } from "../../src/lib/live-workers/hosts";
import { deleteKind, fileIndex, fileLocation, homeFile, homeFiles, trashFiles } from "../../src/lib/files";
import { FILES_APP_DID, mayListFiles } from "../../src/lib/files-app";
import { daysLeft, purgeAt, trashExpired } from "../../src/lib/live-workers/model";
import type { AppSummary } from "../../src/lib/apps";
import type { LiveFile } from "../../src/lib/live-files";

const app = (id: string, name: string) => ({ id, key: `k${id}`, bundleId: `did:key:z${id}`, name, size: 1, addedAt: 1 }) as AppSummary;
const liveFile = (g: Partial<LiveFile> & Pick<LiveFile, "id" | "app">): LiveFile => ({ did: "", kind: "local", from: "new", createdAt: 1, ...g });
const entry = (id: string, extra: Partial<LiveWorkerEntry> = {}): LiveWorkerEntry => ({ id, name: "Board", role: "owner", ...extra });

describe("appos.home in the manifest", () => {
  const manifest = (appos: unknown) =>
    readManifest(packFiles([{ path: "/index.html", body: "<!doctype html><link rel=\"manifest\" href=\"/manifest.webmanifest\">" }, { path: "/manifest.webmanifest", body: JSON.stringify({ name: "Board", appos }) }]));

  it("is true or absent", () => {
    expect(manifest({ home: true }).home).toBe(true);
    expect(manifest({}).home).toBeUndefined();
    expect(manifest({ home: "yes" }).home).toBeUndefined();
    expect(manifest({ home: false }).home).toBeUndefined();
  });

  it("appos.multiple: true or absent", () => {
    expect(manifest({ multiple: true }).multiple).toBe(true);
    expect(manifest({ multiple: 2 }).multiple).toBeUndefined();
  });

  it("appos.extension: a few lowercase letters or digits, no dot", () => {
    expect(manifest({ extension: "board" }).extension).toBe("board");
    for (const bad of [".md", "MD", "a.b", "", "x".repeat(17), 3]) expect(manifest({ extension: bad }).extension).toBeUndefined();
  });

  it("appos.placement: \"server\" or no preference", () => {
    expect(manifest({ placement: "server" }).placement).toBe("server");
    for (const other of ["device", "Server", true, 1, {}]) expect(manifest({ placement: other }).placement).toBeUndefined();
    expect(manifest({}).placement).toBeUndefined();
  });
});

describe("Home's list", () => {
  const board = app("a1", "Life Board");
  const draw = app("a2", "Draw");

  it("spans every host and this device, newest first; a LiveWorker opened here is one file", () => {
    const files = homeFiles(
      [board, draw],
      [
        liveFile({ id: "g1", app: "a2", kind: "cloud", actor: "cloud-Board-c1", title: "Sketch", openedAt: 50 }),
        liveFile({ id: "g2", app: "a2", createdAt: 10 }),
        liveFile({ id: "g3", app: "gone", createdAt: 99 }),
      ],
      new Map([
        ["a1", [entry("home.example.com-Board-main", { home: true })]],
        ["a2", [entry("cloud-Board-c1"), entry("work.example.com-Board-w1")]],
      ]),
    );
    expect(files.map((f) => [f.key, f.title, f.host, f.home ?? false, f.liveFile?.id ?? null])).toEqual([
      ["cloud-Board-c1", "Sketch", "cloud", false, "g1"],
      ["g2", "Draw", "device", false, "g2"],
      // Never opened here: no time, after the rest.
      ["work.example.com-Board-w1", "Draw", "work.example.com", false, null],
      ["home.example.com-Board-main", "Life Board", "home.example.com", true, null],
    ]);
  });

  it("shows hosts' files of apps not on this device, with the app their host names; not once the app is here", () => {
    const ref = { did: "did:key:zBoard", name: "Life Board", src: "https://home.example.com/board-app/board.swbn" };
    const others = [{ ...entry("home.example.com-Board-main", { home: true }), app: ref }];
    const files = homeFiles([draw], [], new Map(), new Set(), others);
    expect(files.map((f) => [f.key, f.title, f.host, f.app.name, f.home, f.install])).toEqual([["home.example.com-Board-main", "Life Board", "home.example.com", "Life Board", true, ref]]);
    // Its app isn't here to delete it with: it can only leave this Home.
    expect(deleteKind(files[0])).toBe("remove");
    // Without a name, the LiveWorker's class.
    expect(homeFiles([], [], new Map(), new Set(), [{ ...others[0], app: { did: ref.did, src: ref.src } }])[0].title).toBe("Board");
    expect(homeFiles([{ ...board, bundleId: "did:key:zBoard" }], [], new Map(), new Set(), others)).toEqual([]);
  });

  it("shows a workspace instead of the LiveWorkers it names", () => {
    const files = homeFiles(
      [draw],
      [liveFile({ id: "ws", app: "a2", kind: "cloud", actors: ["cloud-Board-c1", "work.example.com-Board-w1"], title: "Draw workspace", openedAt: 9 })],
      new Map([["a2", [entry("cloud-Board-c1"), entry("work.example.com-Board-w1"), entry("cloud-Board-c2")]]]),
    );
    expect(files.map((f) => [f.key, f.title, f.workspace?.length ?? 0])).toEqual([
      ["ws", "Draw workspace", 2],
      ["cloud-Board-c2", "Draw", 0],
    ]);
  });

  it("keeps a LiveWorker's file from its live file when its host doesn't list it (offline, or removed)", () => {
    const files = homeFiles([draw], [liveFile({ id: "g1", app: "a2", kind: "cloud", actor: "home.example.com-Board-h1" })], new Map());
    expect(files.map((f) => [f.key, f.host])).toEqual([["home.example.com-Board-h1", "home.example.com"]]);
  });
});

describe("The Files app's index (appos.files.all)", () => {
  const draw = app("a2", "Draw");
  const notes = app("a3", "Notes");

  it("says where each file is stored: its host, and how it is shared", () => {
    expect(fileLocation({ host: "device" })).toBe("This device");
    expect(fileLocation({ host: "cloud", role: "owner" })).toBe("appOS cloud");
    expect(fileLocation({ host: "work.example.com", role: "editor" })).toBe("work.example.com · shared with you");
    expect(fileLocation({ host: "cloud", liveFile: liveFile({ id: "g", app: "a2", live: { id: "f1", key: "secret" } }) })).toBe("appOS cloud · shared by link");
    expect(fileLocation({ host: "device", workspace: ["a", "b"] })).toBe("Workspace on this device · 2 files");
  });

  it("lists every host, this device first, then the cloud and the saved hosts; sizes from the hosts", () => {
    const files = homeFiles(
      [draw, notes],
      [liveFile({ id: "g1", app: "a3", title: "Groceries", openedAt: 20 }), liveFile({ id: "g2", app: "a3", live: { id: "f1", key: "the-link-key" }, title: "Shared", openedAt: 10 })],
      new Map([["a2", [entry("cloud-Board-c1", { size: 2048 }), entry("other.example.com-Board-o1", { role: "viewer" })]]]),
    );
    const index = fileIndex(files, ["work.example.com"]);
    // Nothing here is open to the web.
    expect(index.files.some((f) => f.openWeb)).toBe(false);
    expect(index.hosts.map((h) => [h.id, h.label])).toEqual([
      ["device", "This device"],
      ["cloud", "appOS cloud"],
      ["work.example.com", "work.example.com"],
      // A host only a file names comes last.
      ["other.example.com", "other.example.com"],
    ]);
    expect(index.files.map((f) => [f.key, f.title, f.app.name, f.host, f.location, f.size ?? null, f.shared ?? false])).toEqual([
      ["g1", "Groceries", "Notes", "device", "This device", null, false],
      ["g2", "Shared", "Notes", "cloud", "appOS cloud · shared by link", null, true],
      ["cloud-Board-c1", "Draw", "Draw", "cloud", "appOS cloud", 2048, false],
      ["other.example.com-Board-o1", "Draw", "Draw", "other.example.com", "other.example.com · shared with you", null, true],
    ]);
    expect(index.files[0].app).toEqual({ did: "did:key:za3", name: "Notes" });
    // Where files are, never what's in them or how to reach it: no link keys, no live files.
    const json = JSON.stringify(index);
    expect(json).not.toContain("the-link-key");
    expect(json).not.toContain('"liveFile"');
  });

  it("names and places files as their host keeps them, with its folders, roles and who else is in them", () => {
    const files = homeFiles(
      [draw],
      [liveFile({ id: "g1", app: "a2", kind: "cloud", actor: "cloud-Board-c1", title: "Old title on this device", openedAt: 5 })],
      new Map([["a2", [entry("cloud-Board-c1", { shared: true }), entry("cloud-Board-c2"), entry("cloud-Board-s1", { role: "editor", shared: true })]]]),
      new Set(),
      [],
      new Map([
        ["cloud-Board-c1", { title: "Plan", folder: "w" }],
        ["cloud-Board-s1", { title: "Their board" }],
      ]),
    );
    const index = fileIndex(files, [], [{ id: "w", host: "cloud", name: "Work", parent: "" }]);
    expect(index.hosts.find((h) => h.id === "cloud")).toMatchObject({ folders: true, trash: true });
    expect(index.hosts.find((h) => h.id === "device")?.folders).toBeUndefined();
    expect(index.folders).toEqual([{ id: "w", host: "cloud", name: "Work", parent: "" }]);
    expect(index.files.map((f) => [f.key, f.title, f.folder ?? "", f.role, f.shared ?? false])).toEqual([
      // The host's name wins over this device's title.
      ["cloud-Board-c1", "Plan", "w", "owner", true],
      ["cloud-Board-c2", "Draw", "", "owner", false],
      ["cloud-Board-s1", "Their board", "", "editor", true],
    ]);
  });

  it("gives each cloud file its address, with its app's extension for show", () => {
    const md = { ...draw, extension: "md" } as AppSummary;
    const files = homeFiles([md], [], new Map([["a2", [entry("cloud-Board-p"), entry("cloud-Board-q"), entry("home.example.com-Board-h")]]]), new Set(), [], new Map([
      ["cloud-Board-p", { title: "Q4 plan", path: "/simon/Work/Q4%20plan" }],
      ["cloud-Board-q", { title: "notes.md", path: "/simon/notes.md" }],
    ]));
    const index = fileIndex(files, [], [], "https://appos.example");
    expect(index.files.map((f) => [f.key, f.url ?? null, f.app.ext]).sort()).toEqual([
      ["cloud-Board-p", "https://appos.example/simon/Work/Q4%20plan.md", "md"],
      ["cloud-Board-q", "https://appos.example/simon/notes.md", "md"],
      // Other hosts have no addresses yet.
      ["home.example.com-Board-h", null, "md"],
    ]);
  });

  it("is the Files app's alone, by its DID", () => {
    expect(mayListFiles(FILES_APP_DID)).toBe(true);
    expect(mayListFiles("did:web:appos.assistant-ui.workers.dev:apps:markdown")).toBe(false);
    expect(mayListFiles("did:key:z6MkFiles")).toBe(false);
    expect(mayListFiles("")).toBe(false);
  });
});

describe("Delete", () => {
  const draw = app("a2", "Draw");
  const files = () =>
    homeFiles(
      [draw],
      [
        liveFile({ id: "local", app: "a2", createdAt: 3 }),
        liveFile({ id: "ws", app: "a2", kind: "cloud", actors: ["cloud-Board-w"], createdAt: 2 }),
        liveFile({ id: "old", app: "a2", kind: "cloud", actor: "cloud-Board-old", createdAt: 1 }),
      ],
      new Map([["a2", [entry("cloud-Board-mine"), entry("cloud-Board-shared", { role: "editor" }), entry("home.example.com-Board-h"), entry("cloud-Board-w")]]]),
    );
  const kinds = () => Object.fromEntries(files().map((f) => [f.key, deleteKind(f)]));

  it("a cloud file its owner deletes goes to Trash; other hosts and this device delete it; shared ones leave Home", () => {
    expect(kinds()).toEqual({
      local: "delete",
      ws: "delete",
      // Only this device remembers it (its role is unknown): its host decides.
      "cloud-Board-old": "trash",
      "cloud-Board-mine": "trash",
      "cloud-Board-shared": "remove",
      "home.example.com-Board-h": "delete",
    });
  });

  it("Home leaves out files removed from it here, and those in Trash", () => {
    const keys = homeFiles([draw], [liveFile({ id: "g", app: "a2", kind: "cloud", actor: "cloud-Board-t" })], new Map([["a2", [entry("cloud-Board-mine")]]]), new Set(["cloud-Board-t", "cloud-Board-mine"]));
    expect(keys).toEqual([]);
  });

  it("Trash: each file's app and title, newest first", () => {
    const t = trashFiles([draw], new Map([["a2", [{ id: "cloud-Board-a", name: "Board", deleted: 1 }, { id: "cloud-Board-b", name: "Board", title: "Plan", deleted: 5 }]], ["gone", [{ id: "cloud-Board-c", name: "Board", deleted: 9 }]]]));
    expect(t.map((f) => [f.key, f.title])).toEqual([
      ["cloud-Board-b", "Plan"],
      ["cloud-Board-a", "Draw"],
    ]);
  });

  it("Trash keeps a file 30 days", () => {
    const day = 86400_000;
    expect(purgeAt(0)).toBe(30 * day);
    expect(trashExpired(0, 30 * day - 1)).toBe(false);
    expect(trashExpired(0, 30 * day)).toBe(true);
    expect([daysLeft(0, 0), daysLeft(0, day / 2), daysLeft(0, 29.5 * day), daysLeft(0, 31 * day)]).toEqual([30, 30, 1, 0]);
  });
});

describe("the home rule", () => {
  /** A host that holds one home file once it is made. */
  function hosts(start: LiveWorkerEntry[] = []) {
    const liveWorkers = [...start];
    let made = 0;
    return {
      actors: liveWorkers,
      made: () => made,
      deps: (defaultHost: string) => ({
        defaultHost,
        list: async () => liveWorkers,
        create: async () => {
          made++;
          const e = entry(`${defaultHost}-Board-new${made}`, { home: true });
          liveWorkers.push(e);
          return e;
        },
      }),
    };
  }

  it("makes the home file on first open, on the default host, and reuses it after", async () => {
    const h = hosts([entry("cloud-Board-other")]);
    expect(await homeFile(h.deps("cloud"))).toBe("cloud-Board-new1");
    expect(await homeFile(h.deps("cloud"))).toBe("cloud-Board-new1");
    expect(h.made()).toBe(1);
  });

  it("opens the default host's home file, not another host's", async () => {
    const h = hosts([entry("home.example.com-Board-main", { home: true }), entry("cloud-Board-c1", { home: true })]);
    expect(await homeFile(h.deps("cloud"))).toBe("cloud-Board-c1");
    expect(await homeFile(h.deps("home.example.com"))).toBe("home.example.com-Board-main");
    expect(h.made()).toBe(0);
  });

  it("one home file: the one another host has when the default host has none; none is made", async () => {
    const h = hosts([entry("home.example.com-Board-main", { home: true }), entry("cloud-Board-c1")]);
    expect(await homeFile(h.deps("cloud"))).toBe("home.example.com-Board-main");
    expect(h.made()).toBe(0);
    const deps = { defaultHost: "cloud", list: async () => [], create: async () => Promise.reject(new Error("This app declares no actors.")) };
    await expect(homeFile(deps)).rejects.toThrow("declares no actors");
  });

  it("asks the default host for the home file (?home); an app's own create never does", async () => {
    const calls: string[] = [];
    const cloud: CloudSide = {
      signedIn: async () => true,
      declared: async () => true,
      link: async (id) => `https://appos.test/a/app/${id}`,
      fetch: async (path, init) => {
        calls.push(`${init.method} ${path}`);
        return Response.json({ id: "cloud-Board-h", name: "Board", role: "owner", home: true }, { status: 200 });
      },
    };
    const app = { did: "did:key:zApp", bundle: new ArrayBuffer(0) };
    const res = await createLiveWorker(app, "Board", cloud, { home: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: "cloud-Board-h", host: "cloud", home: true });
    expect(calls).toEqual(["POST /actors/Board?home"]);

    const seen: unknown[] = [];
    const host: LiveWorkerHost = {
      id: "home.example.com",
      create: async (_app, name, opts) => (seen.push(opts), { id: `home.example.com-${name}-h1` }),
      list: async () => [],
      files: async () => [],
      fetch: async () => new Response(null, { status: 404 }),
    };
    const off = registerLiveWorkerHost(host);
    try {
      setDefaultLiveWorkerHost("home.example.com");
      expect(await (await createLiveWorker(app, "Board", cloud, { home: true })).json()).toMatchObject({ host: "home.example.com", home: true });
      expect(await (await createLiveWorker(app, "Board", cloud)).json()).not.toHaveProperty("home");
      expect(seen).toEqual([{ home: true }, { home: false }]);
    } finally {
      off();
      setDefaultLiveWorkerHost(undefined);
    }
  });
});

describe("open to the web (docs/backend.md)", () => {
  it("a LiveWorker its host lists as open shows so on Home, App info and in the Files app's index", () => {
    const draw = app("a2", "Draw");
    const files = homeFiles([draw], [], new Map([["a2", [entry("cloud-Board-c1", { openWeb: true }), entry("cloud-Board-c2")]]]));
    expect(files.map((f) => [f.key, f.openWeb ?? false])).toEqual([
      ["cloud-Board-c1", true],
      ["cloud-Board-c2", false],
    ]);
    expect(fileIndex(files, []).files.map((f) => [f.key, f.openWeb ?? false])).toEqual([
      ["cloud-Board-c1", true],
      ["cloud-Board-c2", false],
    ]);
  });
});
