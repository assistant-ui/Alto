// A person's file tree in the cloud (cloud/drive.ts) and handles (cloud/handles.ts), over node:sqlite.
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { DriveError, ROOT, Tree, baseName, cleanName, freeName } from "../../cloud/drive";
import { Directory, HandleError, cleanHandle, handleFrom } from "../../cloud/handles";

/** A Durable Object's SQL over node:sqlite: each statement runs when it is executed, as there. */
function memorySql() {
  const db = new DatabaseSync(":memory:");
  return {
    exec: (query: string, ...bindings: unknown[]) => {
      const rows = db.prepare(query).all(...(bindings as never[])) as Record<string, unknown>[];
      return { toArray: () => rows };
    },
  };
}

const DRAW = "did:web:simonfarshid.com:apps:draw";
const NOTES = "did:web:appos.assistant-ui.workers.dev:apps:markdown";
const refused = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e instanceof DriveError ? e.code : String(e);
  }
  return "no error";
};

describe("names", () => {
  it("are one clean line without slashes", () => {
    expect(cleanName("  Q4   plan ")).toBe("Q4 plan");
    for (const bad of ["", "  ", "a/b", "a\\b", ".", "..", "x".repeat(121), "a\u0000b", 3]) expect(refused(() => cleanName(bad))).toBe("bad-name");
    expect(baseName("a/b")).toBe("a-b");
    expect(baseName(undefined, "Board")).toBe("Board");
  });

  it("take the next free suffix, ignoring case", () => {
    expect(freeName("Draw", new Set())).toBe("Draw");
    expect(freeName("Draw", new Set(["draw", "draw (2)"]))).toBe("Draw (3)");
    expect(freeName("Draw (2)", new Set(["draw (2)"]))).toBe("Draw (3)");
    expect(freeName("x".repeat(120), new Set(["x".repeat(120)]))).toHaveLength(120);
  });
});

describe("a Drive", () => {
  it("names new files after their app, unique at the top, across apps", () => {
    const t = new Tree(memorySql());
    expect(t.add(DRAW, "cloud-Board-a", "Draw", 1).name).toBe("Draw");
    expect(t.add(DRAW, "cloud-Board-b", "Draw", 2).name).toBe("Draw (2)");
    // Another app's file of the same name: names are unique by name alone.
    expect(t.add(NOTES, "cloud-Doc-c", "draw", 3).name).toBe("draw (3)");
    // The same file again keeps its name.
    expect(t.add(DRAW, "cloud-Board-a", "Other", 4).name).toBe("Draw");
    expect(t.list().files.map((f) => f.name)).toEqual(["Draw", "Draw (2)", "draw (3)"]);
  });

  it("refuses a rename or move onto a taken name, and lets an app name a file only until a person does", () => {
    const t = new Tree(memorySql());
    t.add(DRAW, "a", "Plan", 1);
    t.add(NOTES, "b", "Notes", 2);
    expect(refused(() => t.rename(NOTES, "b", "PLAN"))).toBe("name-taken");
    expect(refused(() => t.rename(NOTES, "missing", "x"))).toBe("no-file");
    // An app's title takes the next free name instead.
    expect(t.rename(NOTES, "b", "Plan", { auto: true }).name).toBe("Plan (2)");
    expect(t.rename(NOTES, "b", "Groceries").name).toBe("Groceries");
    expect(t.get(NOTES, "b")!.named).toBe(true);
    // Renamed by a person: the app's title no longer changes it.
    expect(t.rename(NOTES, "b", "Heading", { auto: true }).name).toBe("Groceries");

    const docs = t.mkdir("Docs", ROOT, 3);
    t.add(DRAW, "c", "Plan", 4); // "Plan (2)" at the top
    expect(t.move(DRAW, "a", docs.id).folder).toBe(docs.id);
    t.rename(DRAW, "c", "Plan");
    expect(refused(() => t.move(DRAW, "c", docs.id))).toBe("name-taken");
    expect(refused(() => t.move(DRAW, "c", "nope"))).toBe("no-folder");
    // Files and folders share a folder's names.
    expect(refused(() => t.rename(DRAW, "c", "docs"))).toBe("name-taken");
  });

  it("nests folders, never inside themselves, and deletes only empty ones", () => {
    const t = new Tree(memorySql());
    const a = t.mkdir("A", ROOT, 1);
    const b = t.mkdir("B", a.id, 2);
    expect(t.mkdir("a", ROOT, 3).name).toBe("a (2)");
    expect(refused(() => t.updateFolder(a.id, { parent: b.id }))).toBe("bad-move");
    expect(refused(() => t.updateFolder(a.id, { parent: a.id }))).toBe("bad-move");
    expect(refused(() => t.updateFolder(b.id, { parent: ROOT, name: "a" }))).toBe("name-taken");
    expect(t.updateFolder(b.id, { name: "Bee" }).name).toBe("Bee");
    t.add(DRAW, "f", "Draw", 4);
    t.move(DRAW, "f", b.id);
    expect(refused(() => t.rmdir(b.id))).toBe("not-empty");
    expect(refused(() => t.rmdir(a.id))).toBe("not-empty");
    t.move(DRAW, "f", ROOT);
    t.rmdir(b.id);
    t.rmdir(a.id);
    expect(t.list().folders.map((f) => f.name)).toEqual(["a (2)"]);
  });

  it("frees a name in Trash and dedupes it on restore, back in its folder or at the top", () => {
    const t = new Tree(memorySql());
    const docs = t.mkdir("Docs", ROOT, 1);
    t.add(DRAW, "a", "Plan", 2);
    t.move(DRAW, "a", docs.id);
    t.trash(DRAW, "a", 3);
    expect(refused(() => t.rename(DRAW, "a", "x"))).toBe("no-file");
    // Its name is free while it's in Trash.
    t.add(DRAW, "b", "Plan", 4);
    t.move(DRAW, "b", docs.id);
    expect(t.restore(DRAW, "a")).toMatchObject({ name: "Plan (2)", folder: docs.id });
    t.trash(DRAW, "a", 5);
    t.move(DRAW, "b", ROOT);
    t.rename(DRAW, "b", "Plan (2)");
    t.rmdir(docs.id);
    // Its folder is gone: back at the top, where its name is taken.
    expect(t.restore(DRAW, "a")).toMatchObject({ name: "Plan (3)", folder: ROOT });
    t.forget(DRAW, "a");
    expect(t.get(DRAW, "a")).toBeUndefined();
  });

  it("migrates existing files: the oldest keeps its name, the rest get (2), (3); nothing until written", () => {
    const t = new Tree(memorySql());
    t.add(DRAW, "known", "Draw", 0);
    const files = [
      { id: "z", app: DRAW, base: "Draw", order: 3 },
      { id: "y", app: DRAW, base: "Draw", order: 1 },
      { id: "x", app: NOTES, base: "Markdown", order: 2 },
      { id: "t", app: DRAW, base: "Old title", order: 4, trashed: 9 },
      { id: "known", app: DRAW, base: "Draw", order: 0 },
    ];
    const plan = t.migrate(files, 10, false);
    expect(plan.map((a) => [a.id, a.name])).toEqual([
      ["y", "Draw (2)"],
      ["x", "Markdown"],
      ["z", "Draw (3)"],
      ["t", "Old title"],
    ]);
    expect(plan.find((a) => a.id === "t")!.trashed).toBe(true);
    expect(t.list().files).toHaveLength(1);
    expect(t.migrate(files, 10, true)).toEqual(plan);
    expect(t.list().files).toHaveLength(5);
    // Run again: nothing left to name.
    expect(t.migrate(files, 11, true)).toEqual([]);
  });
});

describe("a file's path", () => {
  it("is its folders' names, then its name; resolving ignores case and a trailing extension", () => {
    const t = new Tree(memorySql());
    const work = t.mkdir("Work", ROOT, 1);
    const plans = t.mkdir("Plans", work.id, 2);
    t.add(DRAW, "a", "Q4 plan", 3);
    t.move(DRAW, "a", plans.id);
    t.add(NOTES, "b", "notes.v2", 4);
    t.add(NOTES, "c", "Äpfel", 5);
    expect(t.pathOf(DRAW, "a")).toEqual(["Work", "Plans", "Q4 plan"]);
    expect(t.resolve(["work", "PLANS", "q4 plan"])).toEqual({ app: DRAW, id: "a" });
    // The extension is only for show: with or without it, the same file.
    expect(t.resolve(["Work", "Plans", "Q4 plan.board"])).toEqual({ app: DRAW, id: "a" });
    expect(t.resolve(["notes.v2"])).toEqual({ app: NOTES, id: "b" });
    expect(t.resolve(["notes.v2.md"])).toEqual({ app: NOTES, id: "b" });
    expect(t.resolve(["äpfel"])).toEqual({ app: NOTES, id: "c" });
    // A folder, a wrong path, or a file in Trash: nothing.
    expect(t.resolve(["Work"])).toBeUndefined();
    expect(t.resolve(["Plans", "Q4 plan"])).toBeUndefined();
    expect(t.resolve([])).toBeUndefined();
    t.trash(DRAW, "a", 6);
    expect(t.resolve(["Work", "Plans", "Q4 plan"])).toBeUndefined();
    expect(t.pathOf(DRAW, "a")).toBeUndefined();
  });
});

describe("handles", () => {
  it("come from the email's local part, URL-safe, deduped", () => {
    expect(handleFrom("Simon.Farshid+x@assistant-ui.com")).toBe("simon-farshid");
    expect(handleFrom("a@x")).toBe("user");
    expect(handleFrom("api@x")).toBe("user");
    expect(handleFrom(null)).toBe("user");
    const d = new Directory(memorySql());
    expect(d.claim("u1", "simon", 1)).toBe("simon");
    expect(d.claim("u2", "simon", 2)).toBe("simon-2");
    expect(d.claim("u1", "other", 3)).toBe("simon");
    expect(d.userOf("simon-2")).toBe("u2");
  });

  it("change to a free, valid one; the old one is free again", () => {
    const d = new Directory(memorySql());
    d.claim("u1", "simon", 1);
    d.claim("u2", "ada", 2);
    const code = (fn: () => unknown) => {
      try {
        fn();
      } catch (e) {
        return (e as HandleError).code;
      }
    };
    expect(code(() => d.set("u2", "Simon", 3))).toBe("handle-taken");
    expect(code(() => d.set("u2", "api", 3))).toBe("reserved");
    for (const bad of ["a", "-ab", "ab-", "a--b", "a b", "a.b", "x".repeat(33)]) expect(code(() => cleanHandle(bad))).toBe("bad-handle");
    expect(d.set("u1", "@SF", 4)).toBe("sf");
    expect(d.userOf("simon")).toBeNull();
    expect(d.set("u2", "simon", 5)).toBe("simon");
    expect(d.handleOf("u2")).toBe("simon");
  });
});
