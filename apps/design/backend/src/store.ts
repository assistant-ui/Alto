import type { Sql } from "@alto-os/sdk/statewire";
import { Once } from "alto-ui/once-host";
import { z } from "zod";
import { pack, unpack, type Snapshot } from "../../shared/snapshot";
import { apply, blank, readDesign, uid, type Design, type Op } from "../../shared/model";

const name = z.string().trim().min(1).max(100);
const pageEdit = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("create"), name, copy: z.boolean().optional() }),
  z.strictObject({ type: z.literal("rename"), name }),
  z.strictObject({ type: z.literal("reorder"), index: z.int().nonnegative() }),
  z.strictObject({ type: z.literal("delete") }),
]);
export type PageEdit = z.infer<typeof pageEdit>;
export type Change = Op[] | PageEdit | { type: "import"; name: string; design: Design; from?: string } | "undo" | "redo";
/** `from`: the imported file's page it came from, by which another try knows it is here. Kept in its versions, so an undo takes it off. */
export type Sheet = { id: string; name: string; slot: number; from?: string };
export type Receipt = { revision: number; inserted: string[]; page: string };
type FileState = { pages: Sheet[]; revision: number; undo: string | null; redo: string | null };
export type Atomic = <T>(work: () => T) => T;

const first = { id: "page-1", name: "Page 1", slot: 0 };
export function sheet(state: Pick<FileState, "pages">, id?: string) {
  const page = id === undefined ? state.pages[0] : state.pages.find((p) => p.id === id);
  if (!page) throw new Error("This page no longer exists. Read the page list again.");
  return page;
}

export class Store {
  readonly sql: (query: string, ...bindings: unknown[]) => Record<string, unknown>[];
  readonly once: Once;
  readonly atomic: Atomic;
  constructor(sql: Sql, atomic: Atomic) {
    this.sql = (query, ...bindings) => sql.exec(query, ...bindings).toArray();
    this.atomic = atomic;
    this.once = new Once(this.sql);
    this.sql("CREATE TABLE IF NOT EXISTS versions (step INTEGER PRIMARY KEY, author TEXT, body TEXT NOT NULL)");
    this.sql("CREATE TABLE IF NOT EXISTS current_design (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, step INTEGER NOT NULL)");
    this.atomic(() => {
      if (this.sql("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sheets'").length) return;
      this.sql("CREATE TABLE sheets (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT NOT NULL)");
      this.sql("CREATE TABLE IF NOT EXISTS assets (id INTEGER PRIMARY KEY, data TEXT UNIQUE NOT NULL)");
      for (const { step } of this.sql("SELECT step FROM versions")) {
        const [row] = this.sql("SELECT body FROM versions WHERE step = ?", step);
        const doc = readDesign(unpack(this.hydrate(String(row!.body))));
        this.sql("UPDATE versions SET body = ? WHERE step = ?", JSON.stringify([{ ...first, slot: this.write(doc) }]), step);
      }
    });
  }

  private write(doc: Design) {
    const assets: Record<string, number> = {};
    for (const [ref, data] of Object.entries(doc.assets)) {
      const [row] = this.sql("SELECT id FROM assets WHERE data = ?", data);
      assets[ref] = Number((row ?? this.sql("INSERT INTO assets (data) VALUES (?) RETURNING id", data)[0]!).id);
    }
    const body = JSON.stringify({ ...pack(doc), assets });
    return Number(this.sql("INSERT INTO sheets (body) VALUES (?) RETURNING id", body)[0]!.id);
  }

  private asset(id: number) {
    const [row] = this.sql("SELECT data FROM assets WHERE id = ?", id);
    if (!row) throw new Error("An asset is missing from this version.");
    return String(row.data);
  }

  private hydrate(body: string): Snapshot | Design {
    const doc = JSON.parse(body);
    doc.assets ??= {};
    for (const [ref, id] of Object.entries(doc.assets)) {
      if (typeof id === "number") doc.assets[ref] = this.asset(id);
    }
    return doc;
  }

  private body(item: Sheet) {
    if (!item.slot) return JSON.stringify(blank());
    const [row] = this.sql("SELECT body FROM sheets WHERE id = ?", item.slot);
    if (!row) throw new Error("This page is unavailable.");
    return String(row.body);
  }

  snapshot(item: Sheet) {
    return this.hydrate(this.body(item));
  }

  page(item: Sheet): Design {
    return unpack(this.snapshot(item));
  }

  /** A page without its pictures and fonts, which are megabytes: only their names (readAsset). */
  tree(item: Sheet) {
    const { assets, ...layout } = JSON.parse(this.body(item)) as Omit<Snapshot, "assets"> & { assets: Record<string, number> };
    return { design: unpack({ ...layout, assets: {} }), assetRefs: Object.keys(assets) };
  }

  /** A page's layers and data, to compare. Its tokens and fonts are every page's: a new one gives them all a new slot. */
  private own(item: Sheet) {
    const { boards, data } = this.tree(item).design;
    return JSON.stringify([boards, data]);
  }

  readAsset(item: Sheet, ref: string) {
    const { assets } = JSON.parse(this.body(item));
    if (!Object.hasOwn(assets, ref)) throw new Error("No such asset on this page.");
    return this.asset(assets[ref]);
  }

  current(): FileState {
    const [head] = this.sql("SELECT step, revision FROM current_design");
    return head ? this.read(Number(head.step), Number(head.revision)) : { pages: [first], revision: 0, undo: null, redo: null };
  }

  private read(step: number, revision: number): FileState {
    const [row] = this.sql("SELECT body, author FROM versions WHERE step = ?", step);
    if (!row) throw new Error("This version is unavailable.");
    const [previous] = this.sql("SELECT step FROM versions WHERE step = ?", step - 1);
    const [next] = this.sql("SELECT author FROM versions WHERE step = ?", step + 1);
    return { pages: JSON.parse(String(row.body)), revision, undo: previous ? String(row.author) : null, redo: next ? String(next.author) : null };
  }

  /** The page the change leaves open, or nothing where it leaves the file as it was. */
  private change(pages: Sheet[], page: Sheet, changes: Exclude<Change, string>) {
    const index = pages.indexOf(page);
    if (Array.isArray(changes)) {
      const doc = this.page(page);
      const next = apply(doc, changes);
      if (JSON.stringify(next) === JSON.stringify(readDesign(doc))) return;
      page.slot = this.write(next);
      const shared = changes.filter((op) => op.type === "token" || op.type === "font");
      if (shared.length) for (const other of pages) {
        if (other !== page) other.slot = this.write(apply(this.page(other), shared));
      }
      return page.id;
    }
    if (changes.type === "import") {
      const empty = pages.length === 1 && !page.slot;
      if (pages.length >= 100) throw new Error("A file holds up to 100 pages.");
      const doc = readDesign(changes.design);
      const from = z.string().max(100).optional().parse(changes.from);
      if (empty) {
        page.slot = this.write(doc);
        page.name = name.parse(changes.name);
        if (from) page.from = from;
        return page.id;
      }
      const base = this.page(page);
      let additions = false;
      for (const [key, value] of Object.entries(doc.tokens)) {
        if (!Object.hasOwn(base.tokens, key)) additions = true;
        else if (base.tokens[key] !== value) throw new Error("A different value already exists for token " + key + ".");
      }
      for (const [family, weights] of Object.entries(doc.fonts)) for (const [weight, ref] of Object.entries(weights)) {
        const existing = base.fonts[family]?.[weight];
        const value = doc.assets[ref]!;
        if (!existing) additions = true;
        else if (base.assets[existing] !== value) throw new Error("A different font already exists for " + family + " " + weight + ".");
      }
      const tokens = { ...base.tokens, ...doc.tokens };
      function combine(target: Design, source: Design) {
        for (const [family, weights] of Object.entries(source.fonts)) {
          if (!Object.hasOwn(target.fonts, family)) target.fonts[family] = {};
          const faces = target.fonts[family]!;
          for (const [weight, ref] of Object.entries(weights)) faces[weight] ??= source.assets[ref]!;
        }
        return readDesign({ ...target, tokens });
      }
      if (additions) for (const other of pages) other.slot = this.write(combine(this.page(other), doc));
      const slot = this.write(combine(doc, base));
      const next = { id: uid(), name: name.parse(changes.name), slot, ...(from && { from }) };
      pages.splice(index + 1, 0, next);
      return next.id;
    }
    const op = pageEdit.parse(changes);
    if (op.type === "create") {
      if (pages.length >= 100) throw new Error("A file holds up to 100 pages.");
      const doc = this.page(page);
      const slot = op.copy ? page.slot : this.write(readDesign({ ...doc, boards: [], data: {} }));
      const next = { id: uid(), name: op.name, slot };
      pages.splice(index + 1, 0, next);
      return next.id;
    }
    if (op.type === "delete") {
      if (pages.length === 1) throw new Error("Keep at least one page.");
      pages.splice(index, 1);
      return pages[Math.min(index, pages.length - 1)]!.id;
    }
    if (op.type === "rename") {
      if (op.name === page.name) return;
      page.name = op.name;
    } else {
      if (op.index === index) return;
      if (op.index >= pages.length) throw new Error("Choose a position in this file.");
      pages.splice(index, 1);
      pages.splice(op.index, 0, page);
    }
    return page.id;
  }

  /**
   * Makes `changes` on the revision they were made on, or right after the same person's write `after`, which their page had
   * sent before and had no answer to: if that was made and nothing came since, the file is as they mean it. Without a
   * revision (null) they build on `after` alone.
   */
  save(user: string, request: string, revision: number | null, changes: Change, state: FileState, id?: string, after?: string) {
    let saved: FileState | undefined;
    const receipt = this.atomic(() => this.once.do<Receipt>(user + "/" + request, id ? [revision, changes, id] : [revision, changes], () => {
      const now = state.revision;
      if (revision !== now && !(after && this.once.answer<Receipt>(user + "/" + after)?.revision === now)) throw new Error("The design changed. Check the new version and try again.");
      let step = Number(this.sql("SELECT step FROM current_design")[0]?.step ?? 0);
      const pages = state.pages.map((p) => ({ ...p }));
      let page: Sheet;
      if (changes === "undo" || changes === "redo") {
        if (state[changes] !== user) throw new Error("You can only undo or redo your own latest change.");
        step += changes === "undo" ? -1 : 1;
        saved = this.read(step, now + 1);
        // The page whose own design this changed, so the person sees it: the open one if it is among them, or if there is none.
        const changed = (p: Sheet) => pages.some((was) => was.id === p.id && was.slot !== p.slot && this.own(was) !== this.own(p));
        // The step before may have taken `id` away, unanswered when this was pressed: then this may bring it back.
        const open = saved.pages.find((p) => p.id === id);
        page = (open && changed(open) ? open : saved.pages.find(changed) ?? open) ?? saved.pages[0]!;
      } else {
        const open = sheet({ pages }, id);
        const target = this.change(pages, open, changes);
        // No step for it: one would end Redo, and the next Undo would take back nothing.
        if (!target) return { page: open.id, revision: now, inserted: [] };
        page = pages.find((p) => p.id === target)!;
        if (!now) this.sql("INSERT INTO versions VALUES (0, NULL, ?)", JSON.stringify(state.pages));
        this.sql("DELETE FROM versions WHERE step > ? OR step < ?", step, step - 29);
        this.sql("INSERT INTO versions VALUES (?, ?, ?)", ++step, user, JSON.stringify(pages));
        this.sql("DELETE FROM sheets WHERE id NOT IN (SELECT json_extract(j.value, '$.slot') FROM versions, json_each(versions.body) AS j)");
        this.sql("DELETE FROM assets WHERE id NOT IN (SELECT j.value FROM sheets, json_each(sheets.body, '$.assets') AS j)");
        saved = { pages, revision: now + 1, undo: user, redo: null };
      }
      this.sql("INSERT OR REPLACE INTO current_design VALUES (1, ?, ?)", saved.revision, step);
      return { page: page.id, revision: saved.revision, inserted: Array.isArray(changes) ? changes.flatMap((op) => op.type === "insert" ? [op.node.id] : []) : [] };
    }, () => { throw new Error("This edit ID was already used."); }));
    return { saved, receipt };
  }
}
