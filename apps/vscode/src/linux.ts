// The terminal's Linux (terminal.ts): unkernel, Linux compiled to WebAssembly, with no network. The page boots it at
// its first terminal, in a Web Worker so a busy guest never stalls the workbench, with the window's folder at /workspace
// (terminal-fs.ts); each terminal is a login shell of its own there. The kernel ships gzipped (12.7 MB, 4.8 MB so) in
// linux/ with its licenses (vite.config.ts), beside the distro image: Alpine with git and Node.js
// (linux-image/build.ts), which the kernel's worker reads a 1 MiB Range request at a time, through the app's service
// worker, from either kind of bundle. What the guest changes outside /workspace (packages, ~/.npm, its home) is kept
// on a data disk in this origin's OPFS.
import type { WorkerKernel } from "unkernel";
import type { ChangeType } from "./store";
import type { Spawn } from "./terminal";
import { storeFs } from "./terminal-fs";

const KERNEL = "/linux/unkernel.wasm.gz";
const IMAGE = "/linux/vscode.erofs";
const MOUNT = "/workspace";

/** Shells in Linux with the folder `root` of the store in `db` mounted; `changed` hears the guest's changes to it. */
export function linuxShells(db: IDBDatabase, root: string, changed: (type: ChangeType, path: string) => void): Spawn {
  let kernel: Promise<WorkerKernel> | undefined;
  const boot = async () => {
    const started = performance.now();
    const [{ createKernel }, response] = await Promise.all([import("unkernel"), fetch(KERNEL)]);
    if (!response.ok || !response.body) throw new Error(`Couldn't load the kernel (${response.status}).`);
    const vm = await createKernel({
      worker: true,
      kernel: new Response(response.body.pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "application/wasm" } }),
      distro: { kind: "http", url: new URL(IMAGE, location.href).href, readOnly: true, chunkSize: 2 ** 20 },
      // One window holds the disk; in another (DiskInUseError), or with OPFS refused, the guest boots without it.
      disks: [{ kind: "data", template: "bundled", backend: "opfs", name: "vscode", optional: true }],
      mounts: { [MOUNT]: { fs: storeFs(db, root, changed) } },
    });
    console.info(`[vscode] Linux booted in ${Math.round(performance.now() - started)} ms`);
    // `poweroff` and the like: the next terminal boots it again.
    void vm.exited.then(() => (kernel = undefined));
    return vm;
  };
  return async ({ cols, rows }, status) => {
    const first = !kernel;
    if (!kernel) {
      status("Starting Linux…\r\n");
      kernel = boot();
      kernel.catch(() => (kernel = undefined));
    }
    const vm = await kernel;
    // The data disk was left out: another window holds it, or this browser refused OPFS.
    if (first && vm.skippedDisks.length) status(`Changes outside /workspace won't be kept: ${vm.skippedDisks[0].reason}\r\n`);
    return vm.spawn(undefined, undefined, { cols, rows, cwd: MOUNT });
  };
}
