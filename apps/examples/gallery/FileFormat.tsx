// The File format page: the specification of the web app bundle, the file appOS apps are moving to (today they
// ship as .wbn and .swbn). Where it carries over, it matches appOS today: identity and origin labels (src/lib/swbn/identity.ts), keys
// (keys.ts), builds (release.ts), the manifest (manifest.ts) and the boot page's checks (sandbox/src/boot.ts).
import type { ReactNode } from "react";

/** The route (#/file-format) and its title, the last of the Docs pages (gallery/Docs.tsx). */
export const FILE_FORMAT = { slug: "file-format", title: "File format" } as const;

/** The format's names, in one place so a rename is one edit (the magic bytes spell the extension). */
export const BUNDLE = {
  /** What the prose calls it. */
  name: "web app bundle",
  ext: ".webapp",
  /** The first 8 bytes of every head: 0x89, the extension's letters, LF. */
  magic: "89 77 65 62 61 70 70 0A",
  magicText: "\\x89webapp\\n",
  /** Served exploded, the head sits at this path. */
  head: "/.webapp/head",
  /** Paths under this prefix are the format's own. */
  reserved: "/.webapp/",
} as const;

const CHUNK = "64 KiB";

export default function FileFormat() {
  const { name, ext } = BUNDLE;
  return (
    <article className="doc">
      <h1>{FILE_FORMAT.title}</h1>
      <p className="doc-note">
        This is the format appOS is moving to. Today <code>appos-pack</code> and the build plugins write{" "}
        <code>.wbn</code>, signed bundles are <code>.swbn</code>, and nothing reads <code>{ext}</code> yet.
      </p>
      <p>
        An appOS app ships as a <dfn>{name}</dfn> (<code>{ext}</code>): one signed header that names the app, its build
        and every file with its hash, followed by the files' bytes. The same signed header is delivered two ways, both
        first-class: <strong>packed</strong>, as one <code>{ext}</code> file read by range from any static host, a USB
        stick or an email; and <strong>exploded</strong>, as a directory served over plain HTTP. Either way the host is
        never trusted: verifying the header's signature verifies everything, and every byte read later is checked
        against its hash before it is used.
      </p>
      <p className="doc-note">
        It will replace the Signed Web Bundles (<code>.swbn</code>) appOS reads today: their signature covers a hash of
        the whole file, so nothing can be checked until all of it is read. Here the signature covers an index of
        hashes, so any part can be verified alone.
      </p>
      <p>
        "Must" is normative: a writer that breaks a rule writes no {name}, and a reader refuses one that breaks a rule.
      </p>

      <Layout />

      <h2>The head</h2>
      <p>
        A {name} starts with its head: a fixed 20-byte prefix, the header, then the signatures. The lengths come first,
        so a reader gets the whole head with one read of the first 64 KiB (and a second read only for a bigger head).
      </p>
      <Table
        head={["Bytes", "Field", "Value"]}
        rows={[
          ["0–7", "magic", <><code>{BUNDLE.magic}</code> (<code>"{BUNDLE.magicText}"</code>)</>],
          ["8–11", "format version", <>uint32, big-endian: <code>1</code></>],
          ["12–15", "header length H", "uint32, big-endian; at most 16 MiB"],
          ["16–19", "signatures length S", "uint32, big-endian; at most 64 KiB"],
          ["20 …", "header", "H bytes of deterministic CBOR"],
          ["20 + H …", "signatures", "S bytes of CBOR"],
          ["20 + H + S …", "body", <>the files' bytes (packed only). Offsets in the header count from here.</>],
        ]}
      />
      <p>
        A reader must refuse an unknown magic or format version. Offsets count from the body, not from the start of the
        file, so adding a signature changes neither the header nor its hash.
      </p>

      <h2>The header</h2>
      <p>
        The header is one CBOR map in{" "}
        <a href="https://www.rfc-editor.org/rfc/rfc8949#section-4.2.1">core deterministic encoding</a> (shortest forms,
        definite lengths, map keys sorted, no duplicate keys, no tags, no floats). A reader must refuse a header whose
        bytes are not exactly the deterministic encoding of what it decodes to, so one header has one hash.
      </p>
      <Code>{`header = {
  "v":       1,                ; the format version; equals the head's
  ? "id":    tstr,             ; the app's DID; absent only when unsigned
  "version": tstr,             ; the manifest's version: 1–64 characters
  ? "build": uint,             ; appos.build: 1 to 2^31 − 1
  "primary": tstr,             ; the path the app opens on
  "alg":     "sha-256",        ; the hash algorithm of every hash below
  "files":   { + path => file }
}
file = {
  "offset":  uint,             ; from the start of the body
  "length":  uint,
  "hash":    bstr,             ; see Files and chunks
  "headers": { + tstr => tstr },
  ? "chunks": bstr             ; only when length > ${CHUNK}
}`}</Code>
      <p>
        The <dfn>bundle hash</dfn> is the hash (with <code>alg</code>) of the header's bytes, written as lowercase hex.
        It names one build exactly: it covers every file, and not the signatures. Readers ignore keys they don't know
        in the header and in file entries; a change to how bytes are read raises the format version instead.
      </p>

      <h3>Paths</h3>
      <ul>
        <li>
          A path starts with <code>/</code>, is percent-encoded as in a URL path, and has no query, fragment,{" "}
          <code>.</code> or <code>..</code> segment, empty segment or trailing slash. Each path appears once.
        </li>
        <li>
          <code>primary</code> must be a path in <code>files</code>; writers use <code>/index.html</code>.
        </li>
        <li>
          Paths under <code>{BUNDLE.reserved}</code> belong to the format, and paths under <code>/__appos/</code> to the
          appOS runtime: neither may be in <code>files</code>.
        </li>
        <li>
          A request for <code>/</code> is served <code>/index.html</code>, and <code>/a</code> or <code>/a/</code> is
          served <code>/a/index.html</code>, when that path is listed and <code>/a</code> is not.
        </li>
      </ul>

      <h3>Headers</h3>
      <p>
        A file's headers are the HTTP response headers it is served with, names in lowercase.{" "}
        <code>content-type</code> is required. <code>content-length</code>, <code>content-encoding</code>,{" "}
        <code>content-range</code>, <code>transfer-encoding</code> and <code>set-cookie</code> must not appear. Headers
        come only from here, never from the host that sent the bytes; the sandbox may add its own (its content security
        policy, for one).
      </p>

      <h2>Files and chunks</h2>
      <p>
        Each file's bytes are the <code>length</code> bytes at <code>offset</code> in the body, stored as they are,
        uncompressed. Every range must end within the body, and two ranges must not overlap unless they are the same
        range with the same hash (one copy of identical files). Writers put the files back to back with no gaps, the
        primary page and the manifest first, so a first open needs one read.
      </p>
      <p>
        A file of up to {CHUNK} (65,536 bytes) has no <code>chunks</code>, and its <code>hash</code> is the hash of its
        bytes. A longer file is split into {CHUNK} chunks, the last one shorter or full; <code>chunks</code> is the
        hash of each chunk, in order, back to back (32 bytes each for SHA-256), and <code>hash</code> is the hash of{" "}
        <code>chunks</code>. So a reader checks a big file one chunk at a time: it can stream it, render it as it
        arrives, and seek, reading only the chunks that cover the range it wants.
      </p>
      <p>
        <code>hash</code> is also a reader's check on the header itself: a reader must refuse a header in which a
        file's <code>chunks</code> has the wrong length or doesn't hash to its <code>hash</code>.
      </p>

      <h2>Signatures</h2>
      <Code>{`signatures = [ * signature ]           ; 0 to 8
signature  = [ key: tstr, alg: tstr, sig: bstr ]`}</Code>
      <Table
        head={["alg", "key", "sig"]}
        rows={[
          [
            <code>ed25519</code>,
            <>an Ed25519 multikey (<code>z6Mk…</code>), as in a <code>did:key</code></>,
            "64 bytes",
          ],
          [
            <code>ecdsa-p256</code>,
            <>a P-256 multikey (<code>zDn…</code>, the compressed point)</>,
            <>64 bytes, r ‖ s: ECDSA with SHA-256, as WebCrypto writes it</>,
          ],
        ]}
      />
      <p>
        Each signature signs the head's first 12 bytes (the magic and the format version) followed by the header's H
        bytes. Nothing else: not the lengths, not the other signatures, not the body. A reader must verify every
        signature, and refuse the bundle if one fails, if a key's type doesn't match its <code>alg</code>, or if an{" "}
        <code>alg</code> is unknown. Both algorithms are WebCrypto's, so the sandbox verifies in the browser. appOS
        verifies only <code>ed25519</code> today.
      </p>

      <h2>Verifying</h2>
      <p>A reader checks, in order, before it stores or serves a byte:</p>
      <ol>
        <li>The magic, the format version, and the lengths within their limits.</li>
        <li>The header: deterministic, every required field valid, every path valid, every range in bounds.</li>
        <li>Every signature, over the head's first 12 bytes and the header.</li>
        <li>The identity: the DID's keys and the origin (below).</li>
        <li>The build: not older than one that ran on that origin (below).</li>
      </ol>
      <p>
        After that, the header is trusted and the host is not: every file or chunk read later must hash to the value in
        the header before any of it is used. A mismatch fails that read (and the reader may try another host); it never
        falls back to the unchecked bytes.
      </p>

      <h2>Delivery</h2>
      <h3>Packed</h3>
      <p>
        One <code>{ext}</code> file: the head, then the body. A reader reads it whole, or with HTTP Range requests, or
        from a local file: the first 64 KiB (the rest of the head if it is longer), then each file at{" "}
        <code>20 + H + S + offset</code>, a chunk at a time for big ones, merging small neighbours into one read. A host
        that ignores Range is read whole once. Any static host, a USB stick or an email attachment carries it.
      </p>
      <h3>Exploded</h3>
      <p>
        A directory on any HTTP server, at a base URL ending in <code>/</code>: the head (the packed file's bytes up to
        the body) at <code>{BUNDLE.head}</code>, and each file at its own path.
      </p>
      <Code>{`https://example.com/apps/todo/
  ${BUNDLE.head.slice(1)}             the head: prefix, header, signatures
  index.html                each file at base + its path, its bytes as they are
  manifest.webmanifest
  assets/app.js`}</Code>
      <ul>
        <li>
          The reader fetches the head once and verifies it as for a packed file. The head is the same bytes in both
          deliveries, so the bundle hash and the signatures are too.
        </li>
        <li>
          It fetches each file at the base URL plus its path. Only status 200, or 206 for a Range request, counts. The
          server's <code>Content-Type</code> and other headers are ignored. The server may compress the transfer (
          <code>Content-Encoding</code>); hashes are checked on the decoded bytes.
        </li>
        <li>
          A big file is checked chunk by chunk as it streams; a seek asks for a Range aligned to {CHUNK}.
        </li>
      </ul>
      <p>
        Both deliveries need a host that allows cross-origin reads (<code>Access-Control-Allow-Origin</code>), since
        the reader runs on the app's sandbox origin.
      </p>

      <h2>Identity and origin</h2>
      <p>
        <code>id</code> is the app's DID: a <code>did:key</code> (one Ed25519 key, the default of the CLI and of apps
        made on the device), a <code>did:web</code> (keys from the site's <code>did.json</code>) or a{" "}
        <code>did:plc</code> (keys from <code>plc.directory</code>). The keys that may sign a <code>did:web</code> are the
        Ed25519 keys in its document's <code>assertionMethod</code>; a <code>did:plc</code>'s is the one Ed25519 key{" "}
        <code>&lt;did&gt;#appos</code> in its <code>verificationMethod</code>; a <code>did:key</code> is its own key.
      </p>
      <p>
        The DID decides where the app runs. Its origin label is the lowercase base32 of the SHA-256 of the DID's UTF-8,
        all 52 characters, so the app runs on <code>https://&lt;label&gt;.apps.auiusercontent.com</code>, and the
        sandbox there runs only an app whose DID hashes to its own label.
      </p>
      <ul>
        <li>
          <strong>Keys.</strong> At least one signature must be by a key the DID allows now. No key is pinned: a
          publisher who changes its key changes it for every copy, with the app's data kept.
        </li>
        <li>
          <strong>Builds.</strong> The origin remembers the highest build it ran and refuses an older one; an update
          must be newer than the build stored. Builds compare by <code>build</code>; a bundle without one orders by a
          dot-number <code>version</code>, and any bundle with a build is newer than every bundle without.
        </li>
        <li>
          <strong>Unsigned.</strong> A bundle with no signatures has no <code>id</code>. Its identity is the URL it was
          loaded from (https, or http on localhost for development), labelled the same way from the URL, and appOS opens
          it only from the embedding site's own origin: whoever controls that URL controls the app.
        </li>
      </ul>

      <h2>The manifest</h2>
      <p>
        Every {name} holds a web app manifest, the one its primary page links with{" "}
        <code>&lt;link rel="manifest"&gt;</code>. Besides <code>name</code>, <code>description</code> and{" "}
        <code>version</code> (what App info shows), appOS's own settings sit in an <code>appos</code> member:
      </p>
      <Code>{`{
  "name": "Todo",
  "version": "1.2.0",
  "appos": {
    "did": "did:web:example.com:apps:todo",
    "build": 12,
    "update": "https://example.com/apps/todo/updates.json",
    "permissions": ["local-network"]
  }
}`}</Code>
      <ul>
        <li>
          <code>did</code>: the app's identity. When present, the header's <code>id</code> must equal it.
        </li>
        <li>
          <code>build</code> and <code>version</code>: the header's <code>build</code> and <code>version</code> must
          equal them (the header carries them so a reader knows the release before it reads a file).
        </li>
        <li>
          <code>update</code> and <code>channels</code>: where appOS looks for newer builds.
        </li>
        <li>
          <code>permissions</code>: browser features the app's frame needs, delegated when the frame is made.
        </li>
      </ul>
      <p>
        Other members declare a backend (<code>actors</code>, <code>server</code>), what it may reach (
        <code>network</code>), the person's accounts it uses (<code>connections</code>), and more.
      </p>

      <h2>Writing one</h2>
      <ol>
        <li>List the built files, each with its content type (from its extension) and other headers.</li>
        <li>Lay out the body: the primary page and the manifest first, then the rest, back to back.</li>
        <li>Hash each file, by {CHUNK} chunk when it is longer than one.</li>
        <li>Encode the header deterministically, and sign the magic, the version and the header with each key.</li>
        <li>
          Write the head and the body to one <code>{ext}</code> file, or the head to <code>{BUNDLE.head}</code> and
          each file to its path. Adding a signature later rewrites the head only.
        </li>
      </ol>

      <h2>Loading one in appOS</h2>
      <p>
        A load instruction will reach the app's sandbox origin as a message to its boot page, or in the URL fragment it
        opens with. It will name the bundle one of three ways, and the boot page will run every check above before it
        stores or serves a byte; then the service worker will serve each request from the index, checking every read.
      </p>
      <Table
        head={["Field", "Type", "Meaning"]}
        rows={[
          [<code>bundle</code>, "bytes", <>A whole packed file. It is stored, and checked again from storage on every open.</>],
          [<code>url</code>, "string", <>A packed file to read by range.</>],
          [<code>base</code>, "string", <>An exploded directory (ending in <code>/</code>).</>],
          [
            <code>hash</code>,
            "string, optional",
            <>The bundle hash to expect: another header is refused, and a stored bundle with this hash opens with no read at all.</>,
          ],
          [<code>path</code>, "string, optional", <>Open this path instead of <code>primary</code>.</>],
          [
            <code>seed</code>,
            "bytes, optional",
            <>Bytes appOS already read as it added the app (the head, or a prefix of the packed file). Reads they cover are answered from them, and checked all the same.</>,
          ],
        ]}
      />
      <p>
        Exactly one of <code>bundle</code>, <code>url</code> and <code>base</code> is given.
      </p>

      <h2>Extensions</h2>
      <p>Not part of format version 1; named so they fit later without breaking readers.</p>
      <ul>
        <li>
          <strong>Merkle index.</strong> The header signs a Merkle root over the file entries instead of listing them,
          and an exploded host sends each file's entry with an inclusion proof in a response header, so one file can be
          verified without fetching the whole header. For apps with very many files.
        </li>
        <li>
          <strong>More hash algorithms.</strong> Another <code>alg</code> (BLAKE3, say) for every hash in a header.
        </li>
        <li>
          <strong>Compression.</strong> Files stored compressed, with hashes over the stored bytes.
        </li>
      </ul>
    </article>
  );
}

function Code({ children }: { children: string }) {
  return (
    <pre className="doc-code">
      <code>{children}</code>
    </pre>
  );
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="doc-table">
      <table>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {row.map((cell, j) => (
                <td key={j}>{typeof cell === "string" && j === 0 ? <code>{cell}</code> : cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The bytes of a packed bundle, start to end: the head (signed header, signatures), then the body. */
function Layout() {
  const cell = (label: ReactNode, note: string, kind: string, grow = 1) => (
    <div className={`byte ${kind}`} style={{ flexGrow: grow }}>
      <span>{label}</span>
      <small>{note}</small>
    </div>
  );
  return (
    <figure className="bytes" aria-label={`The byte layout of a ${BUNDLE.ext} file`}>
      <div className="bytes-group">
        <div className="bytes-head">
          <span>Head</span>
          <small>read first, in one read; served alone at {BUNDLE.head}</small>
        </div>
        <div className="bytes-row">
          {cell(BUNDLE.magicText, "magic", "head")}
          {cell("1", "version", "head")}
          {cell("H", "header length", "head")}
          {cell("S", "signatures length", "head")}
          {cell("id · version · build · primary · alg · files", "header (signed)", "head", 5)}
          {cell("[key, alg, sig] …", "signatures", "sig", 2)}
        </div>
      </div>
      <div className="bytes-group">
        <div className="bytes-head">
          <span>Body</span>
          <small>offsets count from here</small>
        </div>
        <div className="bytes-row">
          {cell("/index.html", "file", "body", 2)}
          {cell("/manifest.webmanifest", "file", "body", 2)}
          {cell("/assets/app.js", `checked per ${CHUNK} chunk`, "body", 5)}
          {cell("…", "", "body")}
        </div>
      </div>
      <figcaption>
        A packed <code>{BUNDLE.ext}</code>, start to end. Exploded, the head is one file and each file sits at its own
        path.
      </figcaption>
    </figure>
  );
}
