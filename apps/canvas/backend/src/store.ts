import { DEFAULTS, itemOf, settingsOf, type Item, type Settings } from "../../shared/board";

type Sql = (query: string, ...bindings: unknown[]) => Record<string, unknown>[];

/** The board in its SQLite: an item a row, the settings as one, and each picture's data. */
export class Store {
  readonly #sql: Sql;

  constructor(sql: Sql) {
    this.#sql = sql;
    sql(`CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, z REAL NOT NULL, item TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS images (id TEXT PRIMARY KEY, data TEXT NOT NULL)`);
    sql(`CREATE TABLE IF NOT EXISTS board (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  }

  /** Lowest first. A row that isn't an item this code knows is left out, and stays in the file. */
  items(): Item[] {
    return this.#sql(`SELECT item FROM items ORDER BY z, rowid`).flatMap((r) => {
      const item = itemOf(JSON.parse(String(r.item)));
      return typeof item === "string" ? [] : [item];
    });
  }

  put(item: Item): void {
    this.#sql(`INSERT OR REPLACE INTO items (id, z, item) VALUES (?, ?, ?)`, item.id, item.z, JSON.stringify(item));
  }

  remove(id: string): void {
    this.#sql(`DELETE FROM items WHERE id = ?`, id);
  }

  settings(): Settings {
    const [row] = this.#sql(`SELECT value FROM board WHERE key = 'settings'`);
    const kept = row ? settingsOf(JSON.parse(String(row.value))) : {};
    return { ...DEFAULTS, ...(typeof kept === "string" ? {} : kept) };
  }

  setSettings(settings: Settings): void {
    this.#sql(`INSERT OR REPLACE INTO board (key, value) VALUES ('settings', ?)`, JSON.stringify(settings));
  }

  image(id: string): string | undefined {
    const [row] = this.#sql(`SELECT data FROM images WHERE id = ?`, id);
    return row ? String(row.data) : undefined;
  }

  putImage(id: string, data: string): void {
    this.#sql(`INSERT OR IGNORE INTO images (id, data) VALUES (?, ?)`, id, data);
  }

  /** In the order they were stored. */
  imageIds(): string[] {
    return this.#sql(`SELECT id FROM images ORDER BY rowid`).map((r) => String(r.id));
  }

  removeImage(id: string): void {
    this.#sql(`DELETE FROM images WHERE id = ?`, id);
  }
}
