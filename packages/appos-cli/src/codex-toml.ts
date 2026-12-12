// A copy of assistant-ui/board packages/cli/src/codex-toml.ts at 68e81599c94a41fff23ee25b99977cb351f69bf4: change it there, then pnpm -C packages/appos-cli sync:board.
/**
 * The edit `board install codex` makes to Codex's `config.toml`: a `trusted_hash` under `hooks.state."<key>"` for each
 * of the board plugin's hooks, which is what Codex's `/hooks` screen writes when a person trusts one. Everything else in
 * the file stays as it was, byte for byte: a hook's entry that is there gets its new hash in place (its other settings
 * kept), one that is missing is appended as a `[hooks.state."<key>"]` table (the form Codex writes), and an entry of a
 * board hook that no longer exists is removed. The file is read just far enough to find those entries; a file that
 * isn't TOML is refused, and nothing is written.
 */

/** The prefix of every board plugin hook's key in `hooks/list` and `hooks.state`. */
export const BOARD_HOOK_PREFIX = "board@agentbase:";

/**
 * What Codex compares `trusted_hash` with: a hook's `currentHash` up to its `/`. A newer Codex lists
 * "sha256:<hook>/sha256:<script>"; the whole string as `trusted_hash` shows the hook "modified", not trusted.
 */
export const trustedHash = (currentHash: string): string => currentHash.split("/")[0]!;

type Statement = { kind: "table" | "array" | "kv"; path: string[]; start: number; end: number; value?: [number, number] };

export class TomlError extends Error {}

/** The file's tables and key/value lines, each with its whole key path and where it is in the text. */
function statements(src: string): Statement[] {
  const out: Statement[] = [];
  const n = src.length;
  let i = 0;
  let table: string[] = [];
  const fail = (what: string): never => {
    throw new TomlError(`config.toml isn't TOML Board can read (line ${src.slice(0, i).split("\n").length}: ${what}).`);
  };
  const spaces = () => {
    while (src[i] === " " || src[i] === "\t") i++;
  };
  const blank = () => {
    for (;;) {
      spaces();
      if (src[i] === "#") while (i < n && src[i] !== "\n") i++;
      if (src[i] === "\n" || src[i] === "\r") i++;
      else return;
    }
  };
  const lineEnd = () => {
    spaces();
    if (src[i] === "#") while (i < n && src[i] !== "\n") i++;
    if (src[i] === "\r") i++;
    if (i < n && src[i] !== "\n") fail("more after a value");
    if (i < n) i++;
  };
  const basic = (): string => {
    let s = "";
    for (i++; ; i++) {
      const c = src[i];
      if (c === undefined || c === "\n") fail("an unclosed string");
      if (c === '"') {
        i++;
        return s;
      }
      if (c === "\\") {
        const e = src[++i];
        const hex = e === "u" ? 4 : e === "U" ? 8 : e === "x" ? 2 : 0;
        if (hex) {
          s += String.fromCodePoint(parseInt(src.slice(i + 1, i + 1 + hex), 16));
          i += hex;
        } else s += ({ b: "\b", t: "\t", n: "\n", f: "\f", r: "\r", e: "\x1b", '"': '"', "\\": "\\" } as Record<string, string>)[e ?? ""] ?? fail("an unknown escape");
      } else s += c;
    }
  };
  const literal = (): string => {
    const end = src.indexOf("'", i + 1);
    const nl = src.indexOf("\n", i + 1);
    if (end < 0 || (nl >= 0 && nl < end)) fail("an unclosed string");
    const s = src.slice(i + 1, end);
    i = end + 1;
    return s;
  };
  const key = (): string[] => {
    const parts: string[] = [];
    for (;;) {
      spaces();
      if (src[i] === '"') parts.push(basic());
      else if (src[i] === "'") parts.push(literal());
      else {
        const s = i;
        while (i < n && /[A-Za-z0-9_-]/.test(src[i]!)) i++;
        if (s === i) fail("a key");
        parts.push(src.slice(s, i));
      }
      spaces();
      if (src[i] !== ".") return parts;
      i++;
    }
  };
  const multiline = (quote: string) => {
    for (i += 3; ; i++) {
      if (i >= n) fail("an unclosed string");
      if (quote === '"' && src[i] === "\\") i++;
      else if (src.startsWith(quote.repeat(3), i)) {
        i += 3;
        // Up to two quotes right before the closing three belong to the string.
        for (let k = 0; k < 2 && src[i] === quote; k++) i++;
        return;
      }
    }
  };
  const value = (): void => {
    const c = src[i];
    if (src.startsWith('"""', i) || src.startsWith("'''", i)) return multiline(c!);
    if (c === '"') return void basic();
    if (c === "'") return void literal();
    if (c === "[" || c === "{") {
      const close = c === "[" ? "]" : "}";
      i++;
      for (;;) {
        blank();
        if (src[i] === close) return void i++;
        if (close === "}") {
          key();
          spaces();
          if (src[i++] !== "=") fail("an = in an inline table");
          spaces();
        }
        value();
        blank();
        if (src[i] === ",") i++;
        else if (src[i] === close) return void i++;
        else fail(`a , or ${close}`);
      }
    }
    const s = i;
    while (i < n && !",]}#\n\r".includes(src[i]!)) i++;
    while (i > s && (src[i - 1] === " " || src[i - 1] === "\t")) i--;
    if (s === i) fail("a value");
  };
  while (i < n) {
    const start = i;
    spaces();
    const c = src[i];
    if (c === undefined) break;
    if (c === "#" || c === "\n" || c === "\r") {
      blank();
      continue;
    }
    if (c === "[") {
      const array = src[i + 1] === "[";
      i += array ? 2 : 1;
      const path = key();
      if (!src.startsWith(array ? "]]" : "]", i)) fail("a ] closing a table's name");
      i += array ? 2 : 1;
      lineEnd();
      table = path;
      out.push({ kind: array ? "array" : "table", path, start, end: i });
      continue;
    }
    const path = [...table, ...key()];
    spaces();
    if (src[i++] !== "=") fail("an =");
    spaces();
    const from = i;
    value();
    const to = i;
    lineEnd();
    out.push({ kind: "kv", path, start, end: i, value: [from, to] });
  }
  return out;
}

/** A TOML basic string. */
const quoted = (s: string) => `"${s.replace(/[\\"\u0000-\u001f\u007f]/g, (c) => (c === "\\" ? "\\\\" : c === '"' ? '\\"' : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`))}"`;

const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, k) => p === b[k]);
const startsWith = (path: string[], prefix: string[]) => path.length >= prefix.length && prefix.every((p, k) => p === path[k]);

/**
 * `toml` with `trusted_hash` set for each board hook (`hashes`: key → the hash to trust, already cut at its `/`), and
 * no entry left for a board hook that isn't in `hashes`. Only `hooks.state` entries whose key starts with
 * `board@agentbase:` change. Running it again on its own result changes nothing.
 */
export function withTrustedHooks(toml: string, hashes: Record<string, string>): string {
  const all = statements(toml);
  const inline = all.find((s) => s.kind === "kv" && (same(s.path, ["hooks"]) || same(s.path, ["hooks", "state"])));
  if (inline) throw new TomlError(`config.toml writes ${inline.path.join(".")} as one inline table, which can't take more entries. Write it as [hooks.state."<key>"] tables (as Codex's /hooks does), then run this again.`);
  const edits: { start: number; end: number; text: string }[] = [];
  /** Takes the text out, with the blank line it leaves when there is one on either side of it. */
  const remove = (start: number, end: number) => {
    const blankBefore = start === 0 || toml.slice(Math.max(0, start - 2), start) === "\n\n";
    edits.push({ start, end: end + (blankBefore && toml[end] === "\n" ? 1 : 0), text: "" });
  };
  const done = new Set<string>();
  const ours = (s: Statement) => s.path[0] === "hooks" && s.path[1] === "state" && (s.path[2]?.startsWith(BOARD_HOOK_PREFIX) ?? false);
  for (let k = 0; k < all.length; k++) {
    const s = all[k]!;
    if (!ours(s)) continue;
    const hook = s.path[2]!;
    const hash = hashes[hook];
    if (s.kind !== "kv" && s.path.length === 3) {
      // A [hooks.state."<key>"] table: its body runs to the next table.
      let last = k;
      while (all[last + 1]?.kind === "kv") last++;
      if (hash === undefined) {
        remove(s.start, all[last]!.end);
        k = last;
      } else if (!all.slice(k + 1, last + 1).some((b) => same(b.path, [...s.path, "trusted_hash"]))) {
        edits.push({ start: s.end, end: s.end, text: `${toml[s.end - 1] === "\n" ? "" : "\n"}trusted_hash = ${quoted(hash)}\n` });
        done.add(hook);
      }
      continue;
    }
    if (s.kind !== "kv") continue;
    if (hash === undefined) remove(s.start, s.end);
    else if (same(s.path, ["hooks", "state", hook, "trusted_hash"])) {
      edits.push({ start: s.value![0], end: s.value![1], text: quoted(hash) });
      done.add(hook);
    } else if (s.path.length === 3) {
      // `"<key>" = { … }`: an inline table, which can't be edited in place; it is written again as a table below.
      remove(s.start, s.end);
    }
  }
  let out = toml;
  for (const e of edits.sort((a, b) => b.start - a.start)) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  const missing = Object.keys(hashes).filter((hook) => !done.has(hook));
  if (!missing.length) return out;
  const tables = missing.map((hook) => `[hooks.state.${quoted(hook)}]\ntrusted_hash = ${quoted(hashes[hook]!)}\n`).join("\n");
  const body = out.replace(/\s+$/, "");
  return body ? `${body}\n\n${tables}` : tables;
}
