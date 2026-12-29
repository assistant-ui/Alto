// The terminal's Linux (terminal.ts): apps/code/linux's shells, booting the distro image linux.json names (Alpine
// with git and Node.js), with the window's folder at /workspace (terminal-fs.ts); each terminal is a login shell of its
// own there. vite.config.ts puts the kernel in linux/.
import { linuxShells as shells } from "../linux/index.ts";
import type { Spawn } from "./terminal";
import { type Change, type StoreFs, storeFs } from "./terminal-fs";

const MOUNT = "/workspace";

/** Shells in Linux with the folder `root` of the store in `db` mounted; `changed` hears the guest's changes to it, and `moved` is told of others' renames. */
export function linuxShells(db: IDBDatabase, root: string, changed: (changes: Change[]) => void): { spawn: Spawn; moved: StoreFs["moved"] } {
  const fs = storeFs(db, root, changed);
  return { spawn: shells({ name: "code", mounts: { [MOUNT]: { fs } }, cwd: MOUNT }), moved: fs.moved };
}
