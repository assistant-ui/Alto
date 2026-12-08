// Builds the terminal's distro image (src/linux.ts): Alpine 3.24 aarch64 with git and Node.js baked in, as an erofs
// image labelled kwroot that unkernel mounts read-only under the guest's root overlay. The guest has no network, so
// what it runs has to be in the image. Needs Docker on an arm64 host (Apple Silicon runs it natively).
//
//   pnpm vscode:linux-image      writes public/linux/vscode.erofs (gitignored), which `vite build` puts in the bundle,
//                                and packages.txt beside this file: what the image holds and the aports commit each
//                                package was built from, for its source (linux-source.ts)
//
// It follows unkernel's own Alpine image (guest/distro/alpine at the commit the app's unkernel was built from): the
// same pinned minirootfs, rootfs files and account, then erofs with zstd (unkernel's kernel reads zstd and lzma, not
// lz4) and its distro header. Unlike unkernel's build it lays out no boot set, so over 16 MiB the header asks for no
// prefetch and the guest reads the image a 1 MiB Range request at a time.
import { execFileSync, type ExecFileSyncOptions } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { checkUnkernel, UNKERNEL_COMMIT } from "../linux-source.ts";

/** What the image adds to the minirootfs, and the name its root changes are kept under on the data disk. */
const PACKAGES = "git nodejs npm";
export const DISTRO = "vscode";

const app = join(import.meta.dirname, "..");
const out = join(app, "public/linux");
const cache = join(homedir(), ".cache/appos", `unkernel-${UNKERNEL_COMMIT}`);
const run = (cmd: string, args: string[], options: ExecFileSyncOptions = {}) => execFileSync(cmd, args, { stdio: "inherit", ...options });
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

/** unkernel's source at its commit (its Alpine files and pins), fetched once. */
function unkernelSource(): string {
  const src = join(cache, "src");
  if (existsSync(join(src, "guest/distro/alpine/pins.sh"))) return src;
  mkdirSync(src, { recursive: true });
  run("sh", ["-c", `curl -sSfL https://github.com/pithings/unkernel/archive/${UNKERNEL_COMMIT}.tar.gz | tar -xz --strip-components=1 -C "$0"`, src]);
  return src;
}

/** A variable of unkernel's pins.sh, as the shell expands it. */
const pin = (src: string, name: string) =>
  execFileSync("sh", ["-c", `. guest/distro/alpine/pins.sh && printf %s "$${name}"`], { cwd: src, encoding: "utf8" });

/**
 * The distro header in the 1024 bytes before erofs's superblock (unkernel's js/core/distro.ts, guest/lib/image.sh):
 * the image's size, how much to prefetch (all of it up to 16 MiB, else none), its distro name and image id.
 */
function writeHeader(image: string, id: string) {
  const size = statSync(image).size;
  const fd = openSync(image, "r+");
  try {
    const head = Buffer.alloc(1024);
    readSync(fd, head, 0, 1024, 0);
    if (head.some((b) => b !== 0)) throw new Error(`${image}: its first 1024 bytes aren't free for the distro header.`);
    const header = Buffer.alloc(128);
    header.write("KWDISTRO", 0, "ascii");
    header.writeUInt32LE(1, 8);
    header.writeUInt32LE(128, 12);
    header.writeBigUInt64LE(BigInt(size), 16);
    header.writeBigUInt64LE(BigInt(size <= 16 * 2 ** 20 ? size : 0), 24);
    header.write(DISTRO, 32, 32, "utf8");
    header.write(id, 64, 64, "utf8");
    writeSync(fd, header, 0, header.length, 0);
  } finally {
    closeSync(fd);
  }
}

function build() {
  checkUnkernel();
  const src = unkernelSource();
  const context = join(cache, "image");
  mkdirSync(context, { recursive: true });
  copyFileSync(join(import.meta.dirname, "Dockerfile"), join(context, "Dockerfile"));
  const tarball = join(context, "alpine-minirootfs.tar.gz");
  const want = pin(src, "ALPINE_SHA256");
  if (!existsSync(tarball) || sha256(tarball) !== want) run("curl", ["-sSfL", "-o", tarball, pin(src, "ALPINE_URL")]);
  if (sha256(tarball) !== want) throw new Error("The Alpine minirootfs doesn't match unkernel's pinned SHA-256.");

  // The tree, as a tar with owners and modes.
  const tree = join(context, "root.tar");
  run("docker", ["buildx", "build", "--platform", "linux/arm64", "--build-context", `unkernel=${src}`, "--target", "root", "--build-arg", `PACKAGES=${PACKAGES}`, "--build-arg", `DISTRO=${DISTRO}`, "--output", `type=tar,dest=${tree}`, context]);
  const id = `${DISTRO}-${pin(src, "ALPINE_VERSION")}-${sha256(tree).slice(0, 16)}`;
  // A UUID from the id, so the same tree makes the same image.
  const h = createHash("sha256").update(id).digest("hex");
  const uuid = `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;

  // erofs as unkernel makes it (zstd level 15, 128 KiB clusters, fragments), checked, and the packages it holds with
  // their origin (the aports folder that builds them) and license. Debian's mkfs.erofs, since Alpine's has no zstd.
  mkdirSync(out, { recursive: true });
  run("docker", [
    "run", "--rm", "--platform", "linux/arm64", "-v", `${context}:/work`, "-e", `ID=${id}`, "-e", `UUID=${uuid}`, "-e", `NAME=${DISTRO}`, "debian:trixie-slim", "sh", "-euc",
    `apt-get update -qq >/dev/null && apt-get install -y -qq erofs-utils >/dev/null
     mkdir /r && tar -xpf /work/root.tar -C /r --numeric-owner
     echo "$ID" > /r/usr/lib/kw-image
     rm -f /work/$NAME.erofs
     mkfs.erofs --quiet -L kwroot -U "$UUID" -zzstd,level=15 -C131072 -Efragments /work/$NAME.erofs /r
     fsck.erofs /work/$NAME.erofs >/dev/null
     awk -F: '/^P:/{p=$2} /^V:/{v=$2} /^o:/{o=$2} /^c:/{c=$2} /^L:/{l=substr($0,3)} /^$/{if(p)print p" "v" "o" "c" "l; p=""} END{if(p)print p" "v" "o" "c" "l}' /r/lib/apk/db/installed | sort > /work/packages.txt
     chown ${process.getuid?.() ?? 0}:${process.getgid?.() ?? 0} /work/$NAME.erofs /work/packages.txt`,
  ]);
  const image = join(out, `${DISTRO}.erofs`);
  copyFileSync(join(context, `${DISTRO}.erofs`), image);
  writeHeader(image, id);
  writeFileSync(join(import.meta.dirname, "packages.txt"), `# ${id}: package version origin aports-commit license (build.ts)\n${readFileSync(join(context, "packages.txt"), "utf8")}`);
  rmSync(tree);
  console.log(`\n${id} → ${image}: ${statSync(image).size} bytes`);
}

if (import.meta.main) build();
