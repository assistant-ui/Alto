// Git bundles (gitformat-bundle): a header naming refs, then one packfile.
// `git bundle create repo.bundle --all` makes one; `git clone repo.bundle`
// reads one. Versions 2 and 3, SHA-1 only, complete bundles only (no
// prerequisite commits from another repository).

interface Bundle {
  /** [oid, ref name], in the bundle's order. */
  refs: [string, string][];
  pack: Uint8Array;
}

const NL = 0x0a;

/** A bundle's header (its start, up to and including the blank line that ends it): its refs, and where its pack starts. */
export function parseBundleHead(bytes: Uint8Array): { refs: [string, string][]; at: number } {
  const lines: string[] = [];
  let at = 0;
  for (;;) {
    const end = bytes.indexOf(NL, at);
    if (end < 0 || end - at > 1024) throw new Error("This isn't a git bundle.");
    const line = new TextDecoder().decode(bytes.subarray(at, end));
    at = end + 1;
    if (!line) break;
    lines.push(line);
  }
  const [sig, ...rest] = lines;
  if (sig !== "# v2 git bundle" && sig !== "# v3 git bundle") throw new Error("This isn't a git bundle.");
  const refs: [string, string][] = [];
  for (const line of rest) {
    if (line.startsWith("@")) {
      const format = /^@object-format=(.+)$/.exec(line)?.[1];
      if (format && format !== "sha1") throw new Error(`Bundles of ${format} repositories aren't supported.`);
      // A filtered bundle (--filter) leaves out objects its history needs.
      if (line.startsWith("@filter=")) throw new Error("This bundle leaves files out (made with --filter). Make it without one.");
    } else if (line.startsWith("-")) {
      throw new Error("This bundle needs commits it doesn't carry. Make it with --all.");
    } else {
      const m = /^([0-9a-f]{40}) (\S+)$/.exec(line);
      if (!m) throw new Error("This bundle's header can't be read.");
      refs.push([m[1], m[2]]);
    }
  }
  return { refs, at };
}

export function parseBundle(bytes: Uint8Array): Bundle {
  const { refs, at } = parseBundleHead(bytes);
  const pack = bytes.subarray(at);
  if (pack.length < 32 || new TextDecoder().decode(pack.subarray(0, 4)) !== "PACK") throw new Error("This bundle has no packfile.");
  return { refs, pack };
}

/** A v2 bundle's header: the signature, one line per ref, then the blank line before the pack. */
export const bundleHead = (refs: [string, string][]) => new TextEncoder().encode(`# v2 git bundle\n${refs.map(([oid, ref]) => `${oid} ${ref}\n`).join("")}\n`);

export function buildBundle(refs: [string, string][], pack: Uint8Array): Uint8Array {
  const head = bundleHead(refs);
  const out = new Uint8Array(head.length + pack.length);
  out.set(head);
  out.set(pack, head.length);
  return out;
}
