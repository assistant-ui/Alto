// The terminal's Linux (terminal.ts): unkernel, Linux compiled to WebAssembly, with its base system (BusyBox) and no
// network. The page boots it at its first terminal, in a Web Worker so a busy guest never stalls the workbench, with
// the window's folder at /workspace (terminal-fs.ts); each terminal is a login shell of its own there. The kernel
// ships gzipped (12.7 MB, 4.8 MB so) in linux/ with its licenses (vite.config.ts).
import type { WorkerKernel } from "unkernel";
import type { ChangeType } from "./store";
import type { Spawn } from "./terminal";
import { storeFs } from "./terminal-fs";

const KERNEL = "/linux/unkernel.wasm.gz";
const MOUNT = "/workspace";

/** Shells in Linux with the folder `root` of the store in `db` mounted; `changed` hears the guest's changes to it. */
export function linuxShells(db: IDBDatabase, root: string, changed: (type: ChangeType, path: string) => void): Spawn {
  let kernel: Promise<WorkerKernel> | undefined;
  const boot = async () => {
    const [{ createKernel }, response] = await Promise.all([import("unkernel"), fetch(KERNEL)]);
    if (!response.ok || !response.body) throw new Error(`Couldn't load the kernel (${response.status}).`);
    const vm = await createKernel({
      worker: true,
      kernel: new Response(response.body.pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "application/wasm" } }),
      mounts: { [MOUNT]: { fs: storeFs(db, root, changed) } },
    });
    // `poweroff` and the like: the next terminal boots it again.
    void vm.exited.then(() => (kernel = undefined));
    return vm;
  };
  return async ({ cols, rows }, status) => {
    if (!kernel) {
      status("Starting Linux…\r\n");
      kernel = boot();
      kernel.catch(() => (kernel = undefined));
    }
    return (await kernel).spawn(undefined, undefined, { cols, rows, cwd: MOUNT });
  };
}
