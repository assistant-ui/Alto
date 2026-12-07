// The disk esbuild's wasm build reads. esbuild is Go, and Go on js/wasm reaches files through a Node-style `fs` object
// on the global scope (callbacks and file descriptors). Outside Node there's none, so esbuild-wasm would see only what
// plugins hand it; with this one it resolves packages, `exports`, `browser` fields and tsconfig paths itself, from the
// files the runner loaded (build.ts), exactly as it does on a disk.
//
// It has to be on the global scope before esbuild starts (esbuild reads it once), and esbuild's service then takes
// over fds 0 to 2 as its pipe: it sets `read` and `writeSync` here, which keep serving those fds.

/** Files by absolute path ("/my-extension/src/index.ts"). */
export type Files = ReadonlyMap<string, Uint8Array>;

type Callback<T = unknown> = (error: Error | null, result?: T) => void;
type Read = (fd: number, buffer: Uint8Array, offset: number, length: number, position: number | null, callback: Callback<number>) => void;

const S_IFDIR = 0o040000;
const S_IFREG = 0o100000;
/** Node's values, which Go reads at start. */
const constants = { O_RDONLY: 0, O_WRONLY: 1, O_RDWR: 2, O_CREAT: 64, O_EXCL: 128, O_TRUNC: 512, O_APPEND: 1024, O_DIRECTORY: 65536 };

const fail = (code: string, path?: string) => Object.assign(new Error(path ? `${code}: ${path}` : code), { code });

/** Installs the `fs` esbuild reads on the global scope, empty; `use` gives it the files for the next build. */
export function installWasmFs(scope: object = globalThis): { use(files: Files): void } {
  let files: Files = new Map();
  let dirs = new Map<string, Set<string>>();
  const open = new Map<number, { path: string; position: number }>();
  let nextFd = 100;
  let pipeRead: Read | undefined;

  const stat = (path: string) => {
    const data = files.get(path);
    const isDir = !data && dirs.has(path);
    if (!data && !isDir) return undefined;
    const mode = isDir ? S_IFDIR | 0o755 : S_IFREG | 0o644;
    const size = data?.byteLength ?? 0;
    return { dev: 0, ino: 0, mode, nlink: 1, uid: 0, gid: 0, rdev: 0, size, blksize: 4096, blocks: 0, atimeMs: 0, mtimeMs: 0, ctimeMs: 0, isDirectory: () => isDir };
  };
  const statCall = (path: string, callback: Callback) => {
    const s = stat(path);
    if (s) callback(null, s);
    else callback(fail("ENOENT", path));
  };
  const readFile: Read = (fd, buffer, offset, length, position, callback) => {
    const file = open.get(fd);
    const data = file && files.get(file.path);
    if (!file || !data) return callback(fail("EBADF"));
    const start = position ?? file.position;
    const chunk = data.subarray(start, start + length);
    buffer.set(chunk, offset);
    if (position === null) file.position += chunk.byteLength;
    callback(null, chunk.byteLength);
  };

  const fs = {
    constants,
    writeSync(_fd: number, _buffer: Uint8Array): number {
      throw fail("ENOSYS");
    },
    write(fd: number, buffer: Uint8Array, offset: number, length: number, _position: number | null, callback: Callback<number>) {
      callback(null, fs.writeSync(fd, buffer.subarray(offset, offset + length)));
    },
    stat: statCall,
    lstat: statCall,
    open(path: string, _flags: number, _mode: number, callback: Callback<number>) {
      if (!stat(path)) return callback(fail("ENOENT", path));
      const fd = nextFd++;
      open.set(fd, { path, position: 0 });
      callback(null, fd);
    },
    fstat(fd: number, callback: Callback) {
      const file = open.get(fd);
      if (file) statCall(file.path, callback);
      else callback(fail("EBADF"));
    },
    close(fd: number, callback: Callback) {
      open.delete(fd);
      callback(null);
    },
    readdir(path: string, callback: Callback<string[]>) {
      const names = dirs.get(path);
      if (names) callback(null, [...names]);
      else callback(fail(files.has(path) ? "ENOTDIR" : "ENOENT", path));
    },
    readlink(path: string, callback: Callback) {
      callback(fail("EINVAL", path));
    },
  };
  Object.defineProperty(fs, "read", {
    get: (): Read => (fd, ...rest) => (fd === 0 && pipeRead ? pipeRead(fd, ...rest) : readFile(fd, ...rest)),
    set: (read: Read) => {
      pipeRead = read;
    },
  });
  Object.assign(scope, { fs });

  return {
    use(next) {
      files = next;
      dirs = new Map([["/", new Set()]]);
      for (const path of next.keys()) {
        for (let child = path, at = child.lastIndexOf("/"); at >= 0; child = child.slice(0, at) || "/", at = child.lastIndexOf("/")) {
          const dir = child.slice(0, at) || "/";
          const names = dirs.get(dir);
          if (!names) dirs.set(dir, new Set([child.slice(at + 1)]));
          else {
            // A folder seen before has its own folders listed already.
            names.add(child.slice(at + 1));
            break;
          }
        }
      }
    },
  };
}
