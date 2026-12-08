// The complete corresponding source of an app's Linux (index.ts), for GPL-2.0 section 3: unkernel's kernel is Linux
// with unkernel's patches, its base system carries Alpine's static BusyBox, and the app's distro image (image.ts) holds
// Alpine packages, some under a GPL. The app's build puts sourceOffer() in the bundle as linux/SOURCE.md, beside the
// licenses (vite.ts); this script assembles the source it names, to be published beside the bundle at the app's
// sourceUrl:
//
//   node packages/appos-client/src/linux/source.ts <app>/linux.json
//       downloads and checks each file into <app>/linux-source/<unkernel version>/ (Docker reads the distro image's
//       packages' APKBUILDs)
//
// The pins follow the unkernel appos-client installs: its kernel/build.sh (LINUX_BASE, Linux v7.3.4) and
// guest/base/pins.sh (busybox-static-1.37.0-r31 from Alpine 3.24) at the commit in its version. Bumping unkernel
// fails the build until they're updated here.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";

/** The unkernel this source is for: the version in package.json, whose suffix is its commit. */
export const UNKERNEL_VERSION = "0.3.0-261130-3ef745b";
export const UNKERNEL_COMMIT = "3ef745b6d1bbe3c0af1f96cb0ed5591bf7ea2d56";
const APORTS_COMMIT = "c3ef5d10e6ef6528852c51f0564963e2f8c1be19";

/**
 * An app's Linux, from its linux.json: `name` names its distro image (<name>.erofs) and data disk, `packages` are what
 * the image adds to Alpine, and `sourceUrl` is where the source is published, beside the app's bundle (this unkernel's
 * version is a folder under it). `dir` is the app's folder, where linux-packages.txt, public/linux/ and linux-source/
 * live.
 */
export interface LinuxConfig {
  name: string;
  packages: string[];
  sourceUrl: string;
  dir: string;
}

export function readConfig(file: string): LinuxConfig {
  const { name, packages, sourceUrl } = JSON.parse(readFileSync(file, "utf8")) as Omit<LinuxConfig, "dir">;
  return { name, packages, sourceUrl, dir: dirname(resolve(file)) };
}

/** The app's distro image's packages, written by image.ts. */
export const packageList = ({ dir }: Pick<LinuxConfig, "dir">) => join(dir, "linux-packages.txt");

const sourceUrlOf = ({ sourceUrl }: LinuxConfig) => `${sourceUrl}${UNKERNEL_VERSION}/`;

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

/**
 * The distro image's packages under a GPL (packageList, written by image.ts): each with the aports commit it was built
 * from, whose folder for it (APKBUILD, patches) and the upstream sources it names are its source.
 */
export function gplPackages(list: string): { name: string; version: string; origin: string; commit: string; license: string }[] {
  if (!existsSync(list)) return [];
  return readFileSync(list, "utf8")
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => {
      const [name, version, origin, commit, ...license] = line.split(" ");
      return { name, version, origin, commit, license: license.join(" ") };
    })
    .filter((p) => /GPL/.test(p.license));
}

/** Alpine's mirror of every package's upstream sources, by file name. */
const DISTFILES = "https://distfiles.alpinelinux.org/distfiles/v3.24/";

/** Parts stay under the dashboard Worker's 25 MiB limit for a static file. */
const PART = 24 * 2 ** 20;

/** The unkernel installed, or a throw when the pins here are for another one. */
export function checkUnkernel(): string {
  const dir = join(createRequire(import.meta.url).resolve("unkernel/package.json"), "..");
  const { version } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version: string };
  if (version !== UNKERNEL_VERSION) throw new Error(`unkernel is ${version}; update the source pins in packages/appos-client/src/linux/source.ts (${UNKERNEL_VERSION}).`);
  return dir;
}

/** linux/SOURCE.md: where the source is, and the written offer. */
export const sourceOffer = (config: LinuxConfig): string => `# Source for this app's Linux

This app runs unkernel ${UNKERNEL_VERSION}: Linux 7.3.4 compiled to WebAssembly, with BusyBox 1.37.0 in its base
system. Both are under the GNU General Public License, version 2 (LICENSE, beside this file).

The complete corresponding source is published beside this app's bundle, at ${sourceUrlOf(config)}:

${FILES.map((f) => `- \`${f.name}\`: ${f.what}${f.sha256 ? ` (SHA-256 ${f.sha256})` : ""}.`).join("\n")}

${(() => {
  const packages = gplPackages(packageList(config));
  if (!packages.length) return "";
  return `The distro image (${config.name}.erofs) holds Alpine Linux 3.24 packages, each under its own license (its
/lib/apk/db/installed and /usr/share/licenses say which). For each under a GPL, \`alpine/<origin>/\` holds Alpine's
build of it (its aports folder at the commit the package was built from) and the upstream sources that names:

${packages.map((p) => `- ${p.name} ${p.version} (${p.license}), from \`alpine/${p.origin}/\` at aports ${p.commit}.`).join("\n")}

`;
})()}Files over 24 MiB are split into parts; \`cat <name>.part* > <name>\` joins them. SHA256SUMS lists every file.

For at least three years after this version of the app was last distributed, AgentbaseAI Inc. will give any third
party who asks a complete machine-readable copy of this source, on a medium customarily used for software interchange,
for no more than the cost of physically performing the distribution. To ask, write to AgentbaseAI Inc. through
https://www.assistant-ui.com.
`;

const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

function assemble(config: LinuxConfig) {
  checkUnkernel();
  const out = join(config.dir, "linux-source", UNKERNEL_VERSION);
  mkdirSync(out, { recursive: true });
  const sums: string[] = [];
  const write = (name: string, bytes: Uint8Array) => {
    mkdirSync(dirname(join(out, name)), { recursive: true });
    writeFileSync(join(out, name), bytes);
    sums.push(`${sha256(bytes)}  ${name}`);
  };
  /** A file whole, or over PART in parts; SHA256SUMS lists it whole too. */
  const store = (name: string, bytes: Uint8Array) => {
    if (bytes.length <= PART) return write(name, bytes);
    sums.push(`${sha256(bytes)}  ${name}`);
    for (let i = 0; i * PART < bytes.length; i++) write(`${name}.part${String(i).padStart(2, "0")}`, bytes.subarray(i * PART, (i + 1) * PART));
  };
  // curl, not fetch: Alpine's GitLab answers Node's fetch with 406.
  const download = (url: string) => new Uint8Array(execFileSync("curl", ["-sSfL", url], { maxBuffer: 2 ** 30 }));
  for (const file of FILES) {
    const bytes = download(file.url);
    if (file.sha256 && sha256(bytes) !== file.sha256) throw new Error(`${file.name} doesn't match its SHA-256.`);
    store(file.name, bytes);
    console.log(`${file.name}: ${bytes.length} bytes`);
  }
  // The image's GPL packages: each origin's aports folder at its commit, and the sources its APKBUILD names.
  const origins = new Map(gplPackages(packageList(config)).map((p) => [p.origin, p.commit]));
  for (const [origin, commit] of origins) {
    const tried = ["main", "community"].map((repo) => `https://gitlab.alpinelinux.org/api/v4/projects/alpine%2Faports/repository/archive.tar.gz?sha=${commit}&path=${repo}/${origin}`);
    const url = tried.find((u) => execFileSync("curl", ["-sfIL", "-o", "/dev/null", "-w", "%{http_code}", u], { encoding: "utf8" }) === "200");
    if (!url) throw new Error(`No aports folder for ${origin} at ${commit}.`);
    const aports = download(url);
    store(`alpine/${origin}/aports-${commit}.tar.gz`, aports);
    const work = mkdtempSync(join(out, ".aports-"));
    writeFileSync(join(work, "a.tar.gz"), aports);
    execFileSync("tar", ["-xzf", "a.tar.gz", "--strip-components=3"], { cwd: work });
    // APKBUILD is shell: its `source` lists the upstream files, as "name::url" or a URL named by its last segment. It
    // is someone else's code, so it runs in a throwaway container with no network, never on this machine.
    const sources = execFileSync(
      "docker",
      ["run", "--rm", "--network", "none", "-v", `${work}:/a:ro`, "-w", "/a", "alpine:3.24", "sh", "-c", '. ./APKBUILD >/dev/null 2>&1; for s in $source; do printf "%s\\n" "$s"; done'],
      { encoding: "utf8" },
    );
    rmSync(work, { recursive: true });
    for (const entry of sources.split("\n").filter((s) => s.includes("://"))) {
      const [name, from] = entry.includes("::") ? entry.split("::") : [basename(new URL(entry).pathname), entry];
      let bytes: Uint8Array;
      try {
        bytes = download(DISTFILES + name);
      } catch {
        bytes = download(from);
      }
      store(`alpine/${origin}/${name}`, bytes);
      console.log(`alpine/${origin}/${name}: ${bytes.length} bytes`);
    }
  }
  writeFileSync(join(out, "SHA256SUMS"), `${sums.join("\n")}\n`);
  writeFileSync(join(out, "SOURCE.md"), sourceOffer(config));
  console.log(`\n→ ${out}: publish it at ${sourceUrlOf(config)}`);
}

if (import.meta.main) assemble(readConfig(process.argv[2] ?? "linux.json"));
