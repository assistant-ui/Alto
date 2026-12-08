// appos-client/linux: Linux shells in an app's page. unkernel (Linux compiled to WebAssembly, no network) boots at
// the first shell, in a Web Worker so a busy guest never stalls the page, from what the app's build put in linux/
// (vite.ts): the kernel, gzipped, and the app's distro image (image.ts), which the kernel's worker reads a 1 MiB Range
// request at a time through the app's service worker. The app's own data goes in as mounts (an unkernel Fs each);
// what the guest changes outside them (packages, its home) is kept on a data disk in this origin's OPFS.
import type { CreateKernelOptions, Pty, WorkerKernel } from "unkernel";

export interface LinuxOptions {
  /** The app's linux.json `name`: its distro image (<name>.erofs) and its data disk. */
  name: string;
  /** Folders of the app's own data in the guest, by path. */
  mounts: NonNullable<CreateKernelOptions["mounts"]>;
  /** Where each shell starts. */
  cwd: string;
  /** Where the build put linux/ (vite.ts); the page's own origin by default. */
  base?: string;
}

/** A new shell of `size`; `status` gets lines to show before the shell's own output (booting, a missing disk). */
export type LinuxShells = (size: { cols: number; rows: number }, status: (text: string) => void) => Promise<Pty>;

export function linuxShells({ name, mounts, cwd, base = new URL("/linux/", location.href).href }: LinuxOptions): LinuxShells {
  let kernel: Promise<WorkerKernel> | undefined;
  const boot = async () => {
    const started = performance.now();
    const [{ createKernel }, response] = await Promise.all([import("unkernel"), fetch(new URL("unkernel.wasm.gz", base))]);
    if (!response.ok || !response.body) throw new Error(`Couldn't load the kernel (${response.status}).`);
    const vm = await createKernel({
      worker: true,
      kernel: new Response(response.body.pipeThrough(new DecompressionStream("gzip")), { headers: { "content-type": "application/wasm" } }),
      distro: { kind: "http", url: new URL(`${name}.erofs`, base).href, readOnly: true, chunkSize: 2 ** 20 },
      // One window holds the disk; in another (DiskInUseError), or with OPFS refused, the guest boots without it.
      disks: [{ kind: "data", template: "bundled", backend: "opfs", name, optional: true }],
      mounts,
    });
    console.info(`[appos-client/linux] Linux booted in ${Math.round(performance.now() - started)} ms`);
    // `poweroff` and the like: the next shell boots it again.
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
    if (first && vm.skippedDisks.length) status(`Changes outside ${Object.keys(mounts).join(", ")} won't be kept: ${vm.skippedDisks[0].reason}\r\n`);
    return vm.spawn(undefined, undefined, { cols, rows, cwd });
  };
}
