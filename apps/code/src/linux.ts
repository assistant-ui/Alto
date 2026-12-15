// The terminal's Linux (terminal.ts): apps/code/linux's shells, booting the distro image linux.json names (Alpine
// with git and Node.js), with the window's folder at /workspace (terminal-fs.ts); each terminal is a login shell of its
// own there. vite.config.ts puts the kernel in linux/.
import { linuxShells as shells } from "../linux/index.ts";
import type { ChangeType } from "./store";
import type { Spawn } from "./terminal";
import { storeFs } from "./terminal-fs";

const MOUNT = "/workspace";

/** Shells in Linux with the folder `root` of the store in `db` mounted; `changed` hears the guest's changes to it. */
export const linuxShells = (db: IDBDatabase, root: string, changed: (type: ChangeType, path: string) => void): Spawn =>
  shells({ name: "code", mounts: { [MOUNT]: { fs: storeFs(db, root, changed) } }, cwd: MOUNT });
