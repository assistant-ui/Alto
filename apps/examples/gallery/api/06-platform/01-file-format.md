# Inside an Alto bundle

A `.wbn` file holds the responses a web app needs. An index locates each response. A signed build also lets Alto check a single response before the rest of the app has downloaded.

For a first bundle, [pack a folder](#/build-tools/pack-a-folder). To distribute it, [sign and publish an update](#/distribute).

## Trace a request

Suppose the page asks for `/main.js`. The index gives an offset relative to the start of `responses` and a length in bytes. Add the size of the head to get the first byte to fetch. An HTTP range includes its last byte, so the end is `start + length - 1`.

<!-- bundle -->

The [plain HTML counter](#/pack) has three source files. Packing adds a default manifest and an entry for `/`. The two entries for `/` and `/index.html` contain the same HTML in separate places. Their response hashes match.

The byte range covers headers and content together. The browser may download several responses at once, or the entire file for a bundle this small.

## The envelope

Alto writes a Web Bundle, version `b2`, encoded in CBOR. The outer array has five items.

| Item | What it contains |
| --- | --- |
| Magic | Eight bytes encoding `🌐📦` in UTF-8. |
| Version | The bytes `62 32 00 00` in hex. |
| Section lengths | A byte string containing a CBOR array of alternating section names and byte lengths. Fewer than 8,192 bytes. |
| Sections | An array in the same order as the lengths. Each section name occurs once. |
| Total length | An eight-byte unsigned integer in big-endian order, inside a byte string. It includes the nine bytes of this final item. |

The outer array header, magic and version occupy the first 15 bytes. The **head** ends where the `responses` section begins.

## Sections in a build

| Section | Contents |
| --- | --- |
| `primary` | Optional start URL. The packer uses `/`. |
| `index` | A map from URL to `[offset, length]`. The first offset accounts for the responses array header. |
| `integrity` | Hashes of sections and individual encoded responses. |
| `signature` | Present on signed bundles. One to eight pairs of a public key in Multikey form and signature bytes. |
| `responses` | Last. Each response is a pair of byte strings, one for the encoded header map and one for the body. |

The header map has byte-string names and values, including `:status`. Responses sit back to back. In order of increasing offset they cover the array’s entries exactly once. Their physical order can differ from the order of URLs in the index.

## Which hash to use

The integrity section contains a map and a byte string. The map has the SHA-256 of the encoded index, the primary section when present and any additional sections other than `integrity`, `signature` and `responses`. The byte string concatenates the 32-byte SHA-256 of each encoded response **in index order**.

| Value | What it identifies |
| --- | --- |
| Build hash | SHA-256 of the encoded integrity section. Use this for a signed release in the update feed or [loader’s build pin](#/shell-loader). |
| File hash | SHA-256 of every byte of the `.wbn`. The [pack result](#/build-tools) uses this to name output files. |
| `alto.build` | The publisher’s positive integer in the manifest. Alto compares releases using this number. |

Adding another signature to the same signed content changes the file hash and preserves the build hash. Signing an unsigned project can also **change the content** if the CLI adds the app identity, manifest or build number. Take the release hash from the signed result.

## Signing and verification

Alto signs a fixed prefix followed by the 32 raw bytes of the build hash. There are two prefixes, `appos-bundle-integrity\n` and `alto-bundle-integrity\n`, each ending with one newline. **A reader must accept both.** Alto’s signers are moving from the first to the second, and bundles signed with the first stay valid for good. Alto supports ECDSA P-384 with SHA-384 and Ed25519.

A reader checks the index and section hashes, checks every signature and verifies that a signer is authorized by the [app identity](#/spec/app-identity). It applies the release and update policy for that app. It also checks the encoded bytes of each response against its hash. A host reading the entire file can do this up front. A reader using ranges checks each response before use.

An unsigned bundle can carry the same integrity information. The surrounding website supplies the trust decision for a [same-origin embed](#/embed-an-app). There is no publisher signature to check.

## Startup and delivery

The packer puts the start page, manifest and assets needed at startup early in the file. For a nested `/help/index.html` it also creates `/help` unless that path already exists. If the bundle has no file at `/about`, the sandbox serves `/about.html` there, though a `fetch` goes to a matching server route first. Files under `/__alto/` are [reserved for the runtime](#/spec/reserved-paths).

The range reader starts with up to 64 KiB and can ask for more, up to 16 MiB, to read the head and find the manifest. Keep the entry page and manifest small. Serve the original bytes with [byte ranges and CORS](#/embed-an-app/serve-a-signed-bundle). Rewriting or compressing the bundle in transit can change the byte positions the index refers to.
