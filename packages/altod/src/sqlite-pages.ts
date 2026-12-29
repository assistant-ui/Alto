import {
  constants as fsConstants,
  accessSync,
  closeSync,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  type Stats,
  statSync,
} from "node:fs";
import { open } from "node:fs/promises";
import type { DatabaseSync } from "node:sqlite";

/** The smallest SQLite page. On Unix, SQLite treats even a one-byte file as a new database. */
export const MIN_PAGE_BYTES = 512;
/** Through the version-valid-for field that tells us whether to trust the page count. */
const PAGE_COUNT_HEADER = 96;
/** The most a new database has before its first write: on exFAT, macOS's SQLite puts one byte in the file as it makes it. */
export const NEW_DB_BYTES = 1;

/**
 * The start of a database's header, read without SQLite; undefined for a file too short to have one. Never of one this
 * process has open in SQLite: closing the file here would drop the locks SQLite holds on it. An app may have put
 * something else in its database's place; opening a pipe would wait for ever.
 */
export function headerOf(path: string): Buffer | undefined {
  return readHeader(path, 28);
}

function readHeader(path: string, length: number, expected?: Stats): Buffer | undefined {
  const flags = expected ? fsConstants.O_NOFOLLOW : 0;
  const fd = openSync(path, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | flags);
  try {
    const file = fstatSync(fd);
    if (!file.isFile()) return;
    if (expected && (file.nlink !== 1 || file.dev !== expected.dev || file.ino !== expected.ino))
      return;
    const header = Buffer.alloc(length);
    let at = 0;
    while (at < header.length) {
      const bytesRead = readSync(fd, header, at, header.length - at, at);
      if (!bytesRead) return;
      at += bytesRead;
    }
    return header;
  } finally {
    closeSync(fd);
  }
}

function pageSizeOf(header: Buffer | undefined): number | undefined {
  // SQLite stores 65536 as 1 in the two bytes at offset 16.
  const stored = header?.readUInt16BE(16);
  const size = stored === 1 ? 65536 : stored;
  if (size && size >= MIN_PAGE_BYTES && !(size & (size - 1))) return size;
}

function pageCounts(size: number, pageSize: number, header?: Buffer) {
  const whole = Math.floor(size / pageSize);
  // SQLite's in-header page count is current only when the change counter and version-valid-for agree.
  const pages =
    header && hasSqliteHeader(header) && header.readUInt32BE(24) === header.readUInt32BE(92)
      ? header.readUInt32BE(28)
      : 0;
  const partial = size % pageSize !== 0;
  return { whole, pages, partial, short: partial || pages > whole };
}

/**
 * Whether the database at `path` is missing all or part of a page. SQLite rolls a -journal back at the first read,
 * so look again after one. A -wal keeps the page until it is checkpointed. Look before SQLite opens the file,
 * since a rollback gives it its old length with or without the lost pages, and closing checkpoints too: both can fill
 * lost pages with zeroes. Only for altod's own databases, as it reads the -wal whole, at once. A box's app writes its
 * own (boxEndsShort).
 */
function endsShort(path: string, pageSize: number | undefined, header?: Buffer): boolean {
  if (!pageSize) return false;
  const { size } = statSync(path);
  if (size <= NEW_DB_BYTES) return false;
  const { whole, short, partial } = pageCounts(size, pageSize, header);
  if (!short || (header && !hasSqliteHeader(header))) return false;
  if (header && rollsBack(path)) return !journalRestores(path, pageSize, whole + 1);
  try {
    const wal = readFileSync(`${path}-wal`);
    const pages = walPages(pageSize, wal.subarray(0, WAL_HEADER));
    pages?.add(wal.subarray(WAL_HEADER));
    if (pages?.holdFrom(whole + 1)) return false;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  if (partial) return true;
  // Another process may have shrunk the database or finished a checkpoint since we read the count.
  return (
    header !== undefined &&
    statSync(path).size === size &&
    !!readHeader(path, PAGE_COUNT_HEADER)?.equals(header)
  );
}

/** endsShort for a box's database. An ordinary start needs the log only if the main file is short. */
export async function boxEndsShort(path: string, most: number): Promise<boolean> {
  return !(await boxPages(path, most, false));
}

const hasSqliteHeader = (header: Buffer) =>
  header.toString("latin1", 0, 16) === "SQLite format 3\0";

/** A clean close can remove both sidecars. The database still says it reads and writes in WAL mode. */
export function hasWalHeader(header: Buffer | undefined): boolean {
  return header?.[18] === 2 && header[19] === 2 && hasSqliteHeader(header);
}

/** SQLite's iChange advances on commit. A checkpoint can empty the log without changing it. */
export function walChange(path: string) {
  const shm = `${path}-shm`;
  const file = lstatSync(shm, { throwIfNoEntry: false });
  if (!file?.isFile() || file.nlink !== 1) return;
  let header: Buffer | undefined;
  try {
    header = readHeader(shm, 96, file);
  } catch (e) {
    // The last reader can close and remove the index after lstat.
    if (noSidecar(e)) return;
    throw e;
  }
  // Without a lock we can catch SQLite between copies of the index header (https://sqlite.org/walformat.html).
  if (header?.[12] !== 1 || !header.subarray(0, 48).equals(header.subarray(48))) return;
  // Unlike the WAL, the index stores both the words and their checksum in native byte order.
  const words = new Uint32Array(header.buffer, header.byteOffset, 12);
  if (words[0] !== 3_007_000) return;
  let [a, b] = [0, 0];
  for (let i = 0; i < 10; i += 2) {
    a = (a + words[i]! + b) >>> 0;
    b = (b + words[i + 1]! + a) >>> 0;
  }
  if (words[10] === a && words[11] === b) return words[2];
}

/** Before taking a slot, leave any possible rollback or WAL recovery to the normal open checks. */
export function shortWithoutRecovery(path: string): boolean {
  const db = mainPages(path);
  if (!db?.short || !hasSqliteHeader(db.header)) return false;
  const wal = lstatSync(`${path}-wal`, { throwIfNoEntry: false });
  return (!wal || (wal.isFile() && wal.size === 0)) && !hasRollbackJournal(path);
}

/** The committed size for an update, including pages that SQLite hasn't checkpointed yet. */
export async function boxDatabaseBytes(path: string, most: number): Promise<number | undefined> {
  const db = await boxPages(path, most, true);
  if (!db || !hasSqliteHeader(db.header)) return;
  if (db.walPages) return db.walPages * db.pageSize;
  if (!db.pages || db.pages > db.whole) return;
  return db.pages * db.pageSize;
}

export class LinkedBoxDatabase extends Error {}

/** Refuse links before reading pages or letting SQLite roll back a journal. */
function boxDatabaseFile(path: string) {
  const file = lstatSync(path);
  if (file.isSymbolicLink()) throw new LinkedBoxDatabase("is a symbolic link.");
  if (!file.isFile()) return;
  if (file.nlink !== 1) throw new LinkedBoxDatabase("has more than one hard link.");
  return file;
}

function mainPages(path: string) {
  const file = boxDatabaseFile(path);
  if (!file) return;
  const header = readHeader(path, PAGE_COUNT_HEADER, file);
  const pageSize = pageSizeOf(header);
  if (!header || !pageSize) return;
  return { header, pageSize, ...pageCounts(file.size, pageSize, header) };
}

async function boxPages(path: string, most: number, measure: boolean) {
  const db = mainPages(path);
  if (!db) return;
  const { header, pageSize, whole, pages, short } = db;
  let wal;
  if (short || (measure && header[18] === 2)) {
    try {
      wal = await boxWal(path, pageSize, most);
    } catch (e) {
      // An update can use the last checkpoint's size only if the main file isn't short.
      if (short || !(e instanceof WalTooBig)) throw e;
    }
  }
  // A commit may shrink the database. If it grew, the log must actually hold the pages beyond the main file.
  const held = wal?.holdFrom(whole + 1) || (short && rollsBack(path) && (await boxJournalRestores(path, pageSize, whole + 1, most)));
  if ((short || wal?.pageCount) && !held) return;
  return { header, pageSize, whole, pages, walPages: wal?.pageCount };
}

/**
 * The app can write anything here, so altod reads the -wal in pieces, lets its other work go on between them, and
 * throws WalTooBig past `most` bytes. SQLite writes a -wal over from its start and leaves the rest.
 */
async function boxWal(path: string, pageSize: number, most: number) {
  // Neither a link out of the box's folder nor a pipe that never answers.
  const wal = await open(`${path}-wal`, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK).catch((e: unknown) => {
    if (noSidecar(e)) return undefined;
    throw e;
  });
  if (!wal) return;
  try {
    const stat = await wal.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.size < WAL_HEADER) return;
    const limit = Math.min(stat.size, most);
    if (limit < WAL_HEADER) throw new WalTooBig();
    const read = async (buffer: Buffer, at: number) => {
      let offset = 0;
      while (offset < buffer.length) {
        const { bytesRead } = await wal.read(buffer, offset, buffer.length - offset, at + offset);
        if (!bytesRead) return buffer.subarray(0, offset);
        offset += bytesRead;
      }
      return buffer;
    };
    const pages = walPages(pageSize, await read(Buffer.alloc(WAL_HEADER), 0));
    if (!pages) return;
    const frameSize = WAL_FRAME + pageSize;
    const perPiece = Math.ceil(WAL_PIECE / frameSize);
    const piece = Buffer.alloc(perPiece * frameSize);
    for (let at = WAL_HEADER; at + frameSize <= stat.size;) {
      // Cutting a frame at the limit would make a valid commit look incomplete.
      const frames = Math.min(perPiece, Math.floor((limit - at) / frameSize));
      if (!frames) throw new WalTooBig();
      const length = frames * frameSize;
      const batch = await read(piece.subarray(0, length), at);
      // A short batch at EOF can still hold a complete commit.
      if (!pages.add(batch) || batch.length < length) break;
      at += batch.length;
    }
    return pages;
  } finally {
    await wal.close();
  }
}

/** Why a SQLite sidecar didn't open: none, a link, a socket. Any other error says nothing about the database. */
const noSidecar = (e: unknown) => ["ENOENT", "ELOOP", "ENXIO"].includes((e as NodeJS.ErrnoException).code ?? "");

/** A box's -wal or -journal is bigger than altod reads. */
export class WalTooBig extends Error {}

const WAL_HEADER = 32;
/** What comes before each page in a -wal. */
const WAL_FRAME = 24;
/** How much of a box's -wal altod checks in one go: a few milliseconds' work. */
const WAL_PIECE = 1024 * 1024;

/**
 * The pages a -wal's commits hold, read as SQLite recovers it (https://sqlite.org/walformat.html): its frames, up to
 * the last commit before one that isn't whole. undefined for a header that isn't one of a database with this page size.
 */
function walPages(pageSize: number, header: Buffer) {
  if (header.length < WAL_HEADER || header.readUInt32BE(8) !== pageSize) return;
  if ((header.readUInt32BE(0) & ~1) !== 0x377f0682 || header.readUInt32BE(4) !== 3_007_000) return;
  // The last bit of its first number says how the numbers its checksums add up are stored.
  const bigEndian = header.readUInt32BE(0) & 1;
  let [a, b] = [0, 0];
  const sum = (from: Buffer) => {
    for (let i = 0; i < from.length; i += 8) {
      a = (a + (bigEndian ? from.readUInt32BE(i) : from.readUInt32LE(i)) + b) >>> 0;
      b = (b + (bigEndian ? from.readUInt32BE(i + 4) : from.readUInt32LE(i + 4)) + a) >>> 0;
    }
  };
  const holds = (from: Buffer, at: number) => from.readUInt32BE(at) === a && from.readUInt32BE(at + 4) === b;
  sum(header.subarray(0, 24));
  if (!holds(header, 24)) return;
  const salts = header.subarray(16, 24);
  /** Each page's first frame, counted from 1. */
  const pages = new Map<number, number>();
  let frames = 0;
  let committed = 0;
  let last = 0;
  return {
    get pageCount() {
      return last;
    },
    /** Takes the next frames; false once one isn't whole, as nothing after it counts. */
    add(piece: Buffer): boolean {
      const size = WAL_FRAME + pageSize;
      for (let at = 0; at < piece.length; at += size) {
        const frame = piece.subarray(at, at + size);
        // The -wal is written over from its start: a frame with other salts is from before.
        if (frame.length < size || !frame.subarray(8, 16).equals(salts)) return false;
        const page = frame.readUInt32BE(0);
        if (!page) return false;
        sum(frame.subarray(0, 8));
        sum(frame.subarray(WAL_FRAME));
        if (!holds(frame, 16)) return false;
        frames += 1;
        if (!pages.has(page)) pages.set(page, frames);
        // A commit's last frame says how many pages the database has with it.
        const total = frame.readUInt32BE(4);
        if (total) [last, committed] = [total, frames];
      }
      return true;
    },
    /** Whether they hold each of the database's pages from `first` on. */
    holdFrom(first: number): boolean {
      // SQLite never writes the page at 1 GiB, where its locks are.
      for (let page = first; page <= last; page++) if (!(pages.get(page)! <= committed) && page !== 2 ** 30 / pageSize + 1) return false;
      return last > 0;
    },
  };
}

const JOURNAL_HEADER = 28;
const JOURNAL_MAGIC = Buffer.from("d9d505f920a163d7", "hex");

/**
 * Whether rolling the -journal back leaves the database whole, when the file has its pages only up to `first` - 1. Read
 * as SQLite plays a journal back (https://sqlite.org/fileformat2.html#the_rollback_journal): it cuts the file to the
 * length the journal's header names, or grows it to that with empty pages, and puts back the pages the journal holds, up
 * to the first that isn't whole. So each page from `first` to that length must be one of those. Asks for the bytes it
 * needs, as [at, length], and is sent them: fewer where the journal ends.
 */
function* journalRestoring(pageSize: number, size: number, first: number): Generator<[number, number], boolean, Buffer> {
  let [pages, missing, sector] = [0, 0, 0];
  // SQLite never writes the page at 1 GiB, where its locks are.
  const lock = 2 ** 30 / pageSize + 1;
  const held = new Set<number>();
  for (let at = 0; ; at = Math.ceil(at / sector) * sector) {
    const header = yield [at, JOURNAL_HEADER];
    if (header.length < JOURNAL_HEADER) return false;
    if (!header.subarray(0, JOURNAL_MAGIC.length).equals(JOURNAL_MAGIC)) return false;
    if (!at) {
      sector = header.readUInt32BE(20);
      if (sector < 32 || sector > 65536 || sector & (sector - 1) || header.readUInt32BE(24) !== pageSize) return false;
      pages = header.readUInt32BE(16);
      missing = Math.max(0, pages - first + 1) - (first <= lock && lock <= pages ? 1 : 0);
    }
    if (!missing) return true;
    at += sector;
    const record = 4 + pageSize + 4;
    // Its writer counts the pages only when it syncs them. One that never syncs writes -1: all up to the end.
    let records = header.readUInt32BE(8);
    if (records === 0xffffffff) records = Math.floor((size - at) / record);
    // Nothing synced after this header, so nothing was written to the database after it either.
    if (!records) return false;
    for (; records > 0; records--, at += record) {
      const page = yield [at, record];
      if (page.length < record) return false;
      // The checksum is a number from the header plus every 200th byte, counted from the page's end.
      let sum = header.readUInt32BE(12);
      for (let i = pageSize - 200; i > 0; i -= 200) sum += page[4 + i]!;
      const number = page.readUInt32BE(0);
      if (!number || number === lock || page.readUInt32BE(4 + pageSize) !== sum >>> 0) return false;
      if (number >= first && number <= pages && !held.has(number) && held.add(number) && !--missing) return true;
    }
  }
}

/** journalRestoring for altod's own databases. */
function journalRestores(path: string, pageSize: number, first: number): boolean {
  let fd: number;
  try {
    fd = openSync(`${path}-journal`, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | fsConstants.O_NOFOLLOW);
  } catch (e) {
    if (noSidecar(e)) return false;
    throw e;
  }
  try {
    const file = fstatSync(fd);
    if (!file.isFile()) return false;
    const steps = journalRestoring(pageSize, file.size, first);
    let step = steps.next();
    while (!step.done) {
      const piece = Buffer.alloc(step.value[1]);
      step = steps.next(piece.subarray(0, readSync(fd, piece, 0, piece.length, step.value[0])));
    }
    return step.value;
  } finally {
    closeSync(fd);
  }
}

/** journalRestoring for a box's database: the app writes the journal, so altod reads no more than `most` bytes of it, and other work goes on between its pages. */
async function boxJournalRestores(path: string, pageSize: number, first: number, most: number): Promise<boolean> {
  const journal = await open(`${path}-journal`, fsConstants.O_RDONLY | fsConstants.O_NONBLOCK | fsConstants.O_NOFOLLOW).catch((e: unknown) => {
    if (noSidecar(e)) return undefined;
    throw e;
  });
  if (!journal) return false;
  try {
    const file = await journal.stat();
    if (!file.isFile() || file.nlink !== 1) return false;
    const steps = journalRestoring(pageSize, file.size, first);
    let step = steps.next();
    while (!step.done) {
      const [at, length] = step.value;
      if (at + length > most) throw new WalTooBig();
      const piece = Buffer.alloc(length);
      step = steps.next(piece.subarray(0, (await journal.read(piece, 0, length, at)).bytesRead));
    }
    return step.value;
  } finally {
    await journal.close();
  }
}

/** TRUNCATE empties the journal at commit. PERSIST zeroes its header. */
function hasRollbackJournal(path: string): boolean {
  const journal = `${path}-journal`;
  const file = lstatSync(journal, { throwIfNoEntry: false });
  if (!file) return false;
  if (!file.isFile() || file.nlink !== 1) return true;
  if (file.size === 0) return false;
  if (file.size < JOURNAL_HEADER) return true;
  try {
    const header = readHeader(journal, JOURNAL_HEADER, file);
    if (!header) return true;
    // Until the first sync, SQLite leaves the magic zero even when the rest of the header is filled in.
    return header.subarray(0, JOURNAL_MAGIC.length).some((byte) => byte !== 0);
  } catch (e) {
    // Leave a journal we couldn't read to SQLite.
    if (!(e instanceof Error && "syscall" in e)) throw e;
    return true;
  }
}

/** Beside a nonempty -wal the journal is a leftover, so check the database before it opens. */
export const rollsBack = (path: string): boolean =>
  hasRollbackJournal(path) && !statSync(`${path}-wal`, { throwIfNoEntry: false })?.size;

/** For altod's own database and a file's `host.sqlite`. The README's section it names lists each case this is thrown for: a new one goes there too. */
export const shortPageError = (path: string) =>
  new Error(
    `${JSON.stringify(path)} is cut short. Stop altod and restore from a backup (README, "Attachment storage and backups").`,
  );

/** Before open, return the checked header. Once open, SQLite's first read rolls a -journal back. */
export function checkPages(path: string, db?: DatabaseSync): Buffer | undefined {
  const header = db ? undefined : readHeader(path, PAGE_COUNT_HEADER);
  const opened = db?.prepare("SELECT page_size FROM pragma_page_size, pragma_schema_version").get();
  const pageSize = (opened?.page_size as number | undefined) ?? pageSizeOf(header);
  if (endsShort(path, pageSize, header)) throw shortPageError(path);
  return header;
}

export function checkBeforeOpen(path: string): void {
  const header = checkPages(path);
  // Even a read can create a -wal or -shm that stays read-only after write access to the database returns.
  const missing = !existsSync(`${path}-wal`) || !existsSync(`${path}-shm`);
  if (missing && hasWalHeader(header)) accessSync(path, fsConstants.W_OK);
}
