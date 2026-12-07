// The complete corresponding source of the terminal's Linux (src/linux.ts), for GPL-2.0 section 3: unkernel's kernel
// is Linux with unkernel's patches, and its base system carries Alpine's static BusyBox, both GPL-2.0. The build puts
// sourceOffer() in the bundle as linux/SOURCE.md, beside the licenses (vite.config.ts); this script assembles the source
// it names, to be published beside the bundle at SOURCE_URL:
//
//   pnpm vscode:linux-source      downloads and checks each file into apps/vscode/linux-source/<unkernel version>/
//
// The pins follow the unkernel the app installs: its kernel/build.sh (LINUX_BASE, Linux v7.3.4) and
// guest/base/pins.sh (busybox-static-1.37.0-r31 from Alpine 3.24) at the commit in its version. Bumping unkernel
// fails the build until they're updated here.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

/** The unkernel this source is for: the version in package.json, whose suffix is its commit. */
export const UNKERNEL_VERSION = "0.3.0-261130-3ef745b";
const UNKERNEL_COMMIT = "3ef745b6d1bbe3c0af1f96cb0ed5591bf7ea2d56";
const APORTS_COMMIT = "c3ef5d10e6ef6528852c51f0564963e2f8c1be19";

/** Where it's published: beside the app's bundle and DID document (public/apps/vscode/). */
export const SOURCE_URL = `https://appos.assistant-ui.workers.dev/apps/vscode/linux-source/${UNKERNEL_VERSION}/`;

/** Each file of the source: where it comes from, its SHA-256 where upstream publishes one, and what it is. */
const FILES: { name: string; url: string; sha256?: string; what: string }[] = [
  {
    name: "linux-7.3.4.tar.xz",
    url: "https://cdn.kernel.org/pub/linux/kernel/v7.x/linux-7.3.4.tar.xz",
    sha256: "b11b6df8295e8e991ff040b71aaa4994a8b55caa23b6b092907f195b5840fd1f",
    what: "Linux 7.3.4 from kernel.org, the tree unkernel's patches apply to",
  },
  {
    name: `unkernel-${UNKERNEL_COMMIT}.tar.gz`,
    url: `https://github.com/pithings/unkernel/archive/${UNKERNEL_COMMIT}.tar.gz`,
    what: "unkernel at the commit this app runs: its kernel patches (kernel/patches/linux), configuration and the scripts that build unkernel.wasm and its base system (kernel/build.sh, guest/base/)",
  },
  {
    name: "busybox-1.37.0.tar.bz2",
    url: "https://busybox.net/downloads/busybox-1.37.0.tar.bz2",
    sha256: "3311dff32e746499f4df0d5df04d7eb396382d7e108bb9250e7b519b837043a4",
    what: "BusyBox 1.37.0",
  },
  {
    name: `aports-busybox-${APORTS_COMMIT}.tar.gz`,
    url: `https://gitlab.alpinelinux.org/api/v4/projects/alpine%2Faports/repository/archive.tar.gz?sha=${APORTS_COMMIT}&path=main/busybox`,
    what: "Alpine's build of busybox-static 1.37.0-r31, the binary in the base system: its APKBUILD, patches and configuration",
  },
];

/** Parts stay under the dashboard Worker's 25 MiB limit for a static file. */
const PART = 24 * 2 ** 20;

/** The unkernel installed, or a throw when the pins here are for another one. */
export function checkUnkernel(): string {
  const dir = join(createRequire(import.meta.url).resolve("unkernel/package.json"), "..");
  const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string };
  if (version !== UNKERNEL_VERSION) throw new Error(`unkernel is ${version}; update the source pins in apps/vscode/linux-source.ts (${UNKERNEL_VERSION}).`);
  return dir;
}

/** linux/SOURCE.md: where the source is, and the written offer. */
export const sourceOffer = (): string => `# Source for the terminal's Linux

The terminal runs unkernel ${UNKERNEL_VERSION}: Linux 7.3.4 compiled to WebAssembly, with BusyBox 1.37.0 in its base
system. Both are under the GNU General Public License, version 2 (LICENSE, beside this file).

The complete corresponding source is published beside this app's bundle, at ${SOURCE_URL}:

${FILES.map((f) => `- \`${f.name}\`: ${f.what}${f.sha256 ? ` (SHA-256 ${f.sha256})` : ""}.`).join("\n")}

Files over 24 MiB are split into parts; \`cat <name>.part* > <name>\` joins them. SHA256SUMS lists every file.

For at least three years after this version of the app was last distributed, AgentbaseAI Inc. will give any third
party who asks a complete machine-readable copy of this source, on a medium customarily used for software interchange,
for no more than the cost of physically performing the distribution. To ask, write to AgentbaseAI Inc. through
https://www.assistant-ui.com.
`;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function assemble() {
  checkUnkernel();
  const out = join(import.meta.dirname, "linux-source", UNKERNEL_VERSION);
  mkdirSync(out, { recursive: true });
  const sums: string[] = [];
  const write = (name: string, bytes: Uint8Array) => {
    writeFileSync(join(out, name), bytes);
    sums.push(`${sha256(bytes)}  ${name}`);
  };
  for (const file of FILES) {
    // curl, not fetch: Alpine's GitLab answers Node's fetch with 406.
    const bytes = new Uint8Array(execFileSync("curl", ["-sSfL", file.url], { maxBuffer: 2 ** 30 }));
    if (file.sha256 && sha256(bytes) !== file.sha256) throw new Error(`${file.name} doesn't match its SHA-256.`);
    sums.push(`${sha256(bytes)}  ${file.name}`);
    if (bytes.length <= PART) writeFileSync(join(out, file.name), bytes);
    else for (let i = 0; i * PART < bytes.length; i++) write(`${file.name}.part${String(i).padStart(2, "0")}`, bytes.subarray(i * PART, (i + 1) * PART));
    console.log(`${file.name}: ${bytes.length} bytes`);
  }
  writeFileSync(join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
  writeFileSync(join(out, "SOURCE.md"), sourceOffer());
  console.log(`\n→ ${out}: publish it at ${SOURCE_URL}`);
}

if (import.meta.main) assemble();
