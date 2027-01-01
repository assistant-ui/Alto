# Maps: what comes after the basemap

PR 1 (`bnb/maps-basemap`) is the map, search and their speed. The rest of the stack makes Maps social:

| PR | Branch | On | What |
| --- | --- | --- | --- |
| 2 | `bnb/maps-lists` | `bnb/maps-basemap` | Saved places and lists, private in a Maps file, published to the person's Atmosphere account on request |
| 3 | `bnb/maps-plans` | `bnb/maps-lists` | Plans: places in order, with times and notes |
| 4 | `bnb/maps-live` | `bnb/maps-plans` | Live sessions: who else has the file open, where they look and point, following someone |
| 5 | `bnb/maps-routes` | `bnb/maps-plans` | Directions between a plan's stops, worked out in the browser |

Tierney settled the questions this plan asked (2026-12-28): the `com.alto-os.maps` namespace, one record per item,
discovery by link only, plans also published as calendar events, routing in its own PR and browser-first, and public
Photon for search until launch. **The lexicons still wait for Simon before PR 2 starts.** Records in people's own repos
are data they own (AGENTS.md: a one-way door), and a published NSID can't be taken back.

## Where data lives

- **A Maps file** (`alto.extension: "maps"`) is a working map: its lists and plans while they're private or still being
  made, shared with people through Alto's file sharing (the Share pill). The LiveWorker keeps them in the file's SQLite
  and serves them over Statewire, as Baseline and Canvas do (`backend/src/host.ts`).
- **The person's Atmosphere account** gets a list or plan only when they publish it. The page writes it through
  `alto.connections` (`repo:com.alto-os.maps.list` and the others, declared in `alto.connections.atproto.scopes`), shows
  what goes to which account first, and keeps the record's at:// URI in the file, so a change later is a `putRecord`
  to the same key and unpublishing is a `deleteRecord`. Alto's connection can only write records, never read
  (`workers/cloud/atproto.ts`), so the file is what remembers what was published.
- **Reading a published list** from an at:// link resolves the author's DID to their PDS and reads the record with the
  public `com.atproto.repo.getRecord`. Lists are found by link only: no AppView indexes `com.alto-os.maps.*`, so there
  are no lists by people you follow and no search across people.
- **The page's frame storage** keeps only the last view (sessionStorage), which is cheap to lose.

## Lexicons

The namespace is `com.alto-os.maps`: a project's atproto identity is its domain, and nothing in the repo has a namespace
yet. Places use the Lexicon Community's location objects
([community.lexicon.location](https://github.com/lexicon-community/lexicon/tree/main/community/lexicon/location)), the
same ones `community.lexicon.calendar.event` uses, so other apps can read where a place is without knowing Maps.
lexicon.garden has no place-list lexicon to reuse. Bluesky's `app.bsky.graph.list` and `listitem` set the pattern of one
record per item.

### `com.alto-os.maps.defs#place` (object)

| Field | Type | |
| --- | --- | --- |
| `name` | string, maxGraphemes 300 | required |
| `geo` | ref `community.lexicon.location.geo` | required: latitude and longitude as strings |
| `address` | ref `community.lexicon.location.address` | optional |
| `osm` | string, maxLength 40 | optional: the OpenStreetMap element, `node/123`, `way/123` or `relation/123` |

A place is copied into each record, not referenced: a list stays whole if OpenStreetMap renames or removes the place.

### `com.alto-os.maps.list` (record, key `tid`)

| Field | Type | |
| --- | --- | --- |
| `name` | string, maxGraphemes 100 | required |
| `description` | string, maxGraphemes 3000 | optional |
| `createdAt` | datetime | required |

### `com.alto-os.maps.item` (record, key `tid`)

| Field | Type | |
| --- | --- | --- |
| `list` | at-uri of a `com.alto-os.maps.list` in the same repo | required |
| `place` | ref `#place` | required |
| `note` | string, maxGraphemes 3000 | optional |
| `createdAt` | datetime | required |

One record per item: adding a place is one `createRecord`, with no read of the list first, which the write-only
connection couldn't do anyway. Saved places are the items of a list the person names (Maps offers "Saved" first).

### `com.alto-os.maps.plan` (record, key `tid`)

| Field | Type | |
| --- | --- | --- |
| `name` | string, maxGraphemes 100 | required |
| `description` | string, maxGraphemes 3000 | optional |
| `startsAt`, `endsAt` | datetime | optional |
| `stops` | array of `#stop`, maxLength 100 | required |
| `createdAt` | datetime | required |

`#stop` is `{ place: ref #place (required), at?: datetime, note?: string maxGraphemes 1000 }`. A plan is published
whole (`putRecord` on its key), so its stops live inside it, in order.

### A plan with a start time is also a `community.lexicon.calendar.event`

So calendar apps on atproto show it, a plan with `startsAt` is published twice: the plan, and an event made from it
(`name`, `description`, `startsAt`, `endsAt`, `createdAt`, and `locations` as each stop's `geo`, in order). The two
link by key, with no field of our own on either:

- **Same record key.** The event is put at the plan's own tid, so `at://<did>/com.alto-os.maps.plan/<tid>` and
  `at://<did>/community.lexicon.calendar.event/<tid>` are one plan. Maps finds one from the other without a read.
- **The event points back** with the lexicon's own `uris`: `{ uri: "at://<did>/com.alto-os.maps.plan/<tid>", name: "Plan in Maps" }`,
  so an app that doesn't know Maps still links to the plan.
- **Writes go together**: publishing or changing the plan `putRecord`s both, removing its start time `deleteRecord`s
  the event, and unpublishing deletes both. The file keeps the one tid. The scopes add `repo:community.lexicon.calendar.event`.

Each lexicon's JSON goes in `apps/maps/lexicons/` in PR 2, published by a `_lexicon.maps.alto-os.com` TXT record to the
DID that holds the schema records, per [Lexicon resolution](https://atproto.com/specs/lexicon#lexicon-publication-and-resolution).

## Sync in a Maps file

No CRDT library: the repo has none, and Statewire's host already puts every change in one order. Yjs or Automerge would
be a second sync path beside it.

- **Commands** change one row each: `addList`, `renameList`, `removeList`, `addItem`, `moveItem`, `noteItem`,
  `removeItem`, then `addPlan`, `setStop`, `moveStop`, `removeStop` in PR 3. The page makes each new row's id, so a retry
  after a lost answer adds nothing (Canvas does the same). `canWrite` gates every command.
- **Order** of items and stops is a sort key between neighbors, so moving one doesn't touch the rest. Baseline's
  `src/order.ts` does this already and comes back from the copy PR 1 trimmed.
- **Conflicts**: two people changing different rows both land. Two changing the same field: the later command at the
  host wins, and everyone sees it at once. A note two people type in together merges with `alto-ui/rebase`, as Docs and
  Canvas do.
- **Agents** get the same commands as MCP tools (`list_places`, `add_place`, `plan_day`), from the same host.
- **Publishing** is from the page, since only the page can ask for the Atmosphere connection. A published list's at://
  URI is a column on the list. Changing a published list marks it changed until it's published again.

## Live sessions (PR 4)

`alto-ui/here` already says who has the file open, as Statewire context that's never stored. Maps extends it with
`Here<{ view, pointer? }>`: each page's center, zoom, bearing and pitch, and where its pointer is on the map, at most ten
times a second while it moves. The page shows each person's pointer as a pin in their color, and their name in the bar.
Picking a name follows their view until the person moves the map themselves. Edits are the commands above, so they're
already live for everyone.

## Directions (PR 5): browser-first

PR 3's stops are joined by straight lines. PR 5 routes between them in the tab: a WASM engine over a road graph for
the region the plan is in, downloaded once and kept in the file's cache, with a hosted engine only when the region's
graph is too big for the device or the plan spans regions. Nothing is added before PR 5. The candidates, as of
2026-12-28:

| | [MPEE](https://github.com/punnerud/mpee) | [`@jansoft/mbujkanji-valhalla-wasm`](https://www.npmjs.com/package/@jansoft/mbujkanji-valhalla-wasm) | [brx](https://github.com/Carreau/brx) |
| --- | --- | --- | --- |
| Maintenance | Since 2026-05, tag v0.8.1, last commit 2026-12-28, one maintainer, in bursts | 0.1.2 on 2026-04-25, nothing since, one maintainer | 6 commits in July 2026 |
| License | MIT in its README and Cargo.toml, but no LICENSE file | [MIT](https://github.com/janitdevelopers/mbukanji-valhalla-wasm/blob/main/LICENSE), over Valhalla (MIT) | None: all rights reserved, so unusable |
| Graph | Built offline from OSM PBF. San Francisco is [33 MB gzipped](https://github.com/punnerud/mpee/tree/main/demo/data), Greater London [392 MB](https://github.com/punnerud/mpee/blob/main/README.md?plain=1#L509-L516) | Valhalla's tiles as one tar, all [copied into memory](https://github.com/janitdevelopers/mbukanji-valhalla-wasm/blob/main/native/wasm_bindings.cpp#L127). No sizes published | Overpass JSON, built in the tab. No sizes published |
| Query | [0.35 ms native for a London route](https://github.com/punnerud/mpee/blob/main/README.md?plain=1#L509-L516). No WASM figure | None published | Plain JS A*, none published |
| Profiles | Car, bike and foot, with turn restrictions, but its WASM `route()` [is car only](https://github.com/punnerud/mpee/blob/main/crates/mpee-wasm/src/lib.rs#L120-L122) | Auto, bike, foot and truck, on Valhalla 3.4.0 (2023) | Bike, foot and car, one-way streets only |
| In a browser | [Live demo](https://punnerud.github.io/mpee/demo/), on the main thread, no cross-origin isolation needed | No demo, 7 MB of WASM, the README asks for COOP/COEP | Worker plus IndexedDB |

Also worth trying: [valhalla-browser](https://github.com/tobilg/valhalla-wasm) (MIT). It runs in a worker and loads
tiles lazily, which is the only way to cover more than a metro.

**What fits in a tab.** A graph with geometry and names takes about 200 bytes an edge. OSRM's planet needs
[about 123 GiB](https://github.com/Project-OSRM/osrm-backend/wiki/Disk-and-Memory-Requirements) over
[about 590M edges](https://github.com/graphhopper/graphhopper/blob/master/docs/core/deploy.md). Bare
contraction-hierarchy topology takes about 10 bytes an arc ([Bast et al.](https://arxiv.org/abs/1504.05140)). With 300 to
500 MB for the WASM heap on desktop and less on phones:

- **A metro fits**, like San Francisco (33 MB gzipped in MPEE). Greater London (392 MB in MPEE, 261 MB in OSRM) is at
  the desktop limit and past a phone's.
- **A US state doesn't**: California is about 8.5M edges, so about 1.7 GB, unless the engine loads tiles lazily.
- **A country or the planet doesn't**: the planet's bare topology alone (about 5.9 GB) is past wasm32's 4 GiB limit.

So PR 5 ships metro graphs, cut per region like the basemap's extracts, and falls back to the hosted engine for
everything else. The plan is to try MPEE first in a worker, and pair it with self-hosted OSRM as the fallback, since
MPEE [answers OSRM's HTTP API](https://github.com/punnerud/mpee/blob/main/docs/osrm.md) from the same build. If bike and
foot or multi-state coverage matters more, valhalla-browser over self-hosted Valhalla is the other pair. MPEE's heap
size and query time in WASM are still unmeasured, so PR 5 measures them first.

## Search

Public Photon until launch (`src/sources.ts`), with the page waiting for a pause in typing. A self-hosted Photon replaces
it before launch.
