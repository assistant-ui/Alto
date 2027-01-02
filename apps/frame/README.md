# Frame

`apps/frame` is design on an infinite canvas, one design per `.frame` file: frames, shapes, paths and text, live for
everyone on the file and for their agents, exported as PNG or SVG. Owners and editors change it; viewers look.

- **The page** (`src/`): the canvas and its tools, over the shared document model in `shared/model` and editor helpers in `src/model`.
- **The file** (`backend/`): the design's nodes in the LiveWorker's SQLite, a row each. Agents use its MCP tools at the
  file's address + `/mcp`:
  - `read { from? }`: the nodes by id, as `{ nodes: { [id]: node }, next? }`, about 256 KB a page; pass `next` as
    `from` for the rest.
  - `apply { ops }`: one batch of ops, run as the page runs its own and checked whole. A batch that fails a check
    changes nothing and says why. Answers `{ changed }`, how many nodes changed, and `missing`, the ids it set or made that aren't in the design after it.

## Nodes

Every node (`SceneNode`, `shared/model/types.ts`) has `id` (16 characters of `0-9a-z`), `type`, `parentId` (a `frame` or
`group`, or `null` at the top), `index` (a [fractional-indexing](https://www.npmjs.com/package/fractional-indexing)
key like `a0`; later siblings draw on top), `name`, `x`, `y`, `width`, `height` (from the parent's top left),
`rotation` (degrees, clockwise), `opacity` (0 to 1), `visible` and `locked`. All but `group` also have `fills` and
`strokes`, lists of `{ color: "#rrggbb", opacity }` (a stroke adds `width`).

| `type` | its own fields |
|---|---|
| `frame` | `cornerRadius`, `layoutDirection` (`none`, or `horizontal` or `vertical`, which places its children), `layoutGap`, `layoutPadding`, `clipsContent` |
| `rect` | `cornerRadius` |
| `ellipse` | none |
| `group` | optional `fit` records how fitting shifted the box and the origin shared by its children |
| `line` | none: a segment from (0, 0) to (`width`, 0), turned by `rotation` |
| `path` | `points`: `{ x, y, in?, out? }` anchors with optional curve handles, and `closed` |
| `text` | `content`, `fontFamily` (`sans`, `serif`, `mono`), `fontSize`, `fontWeight` (100 to 900), `align` (`left`, `center`, `right`) |

## Ops

`parseOps` in `shared/model/serialize.ts` reads each one:

- `{ "type": "create", "node": <a whole node> }` adds it. An agent can replace an existing node with its revision.
- `{ "type": "set", "id": "...", "props": { ... } }` changes some of a node's fields (not `id` or `type`).
- `{ "type": "delete", "id": "..." }` removes one node. Delete its children in the same batch, or the batch is refused.

The page marks the properties it changes, or the whole layer for a delete. The file leaves newer changes alone
and names those layers in `kept`. Auto layout controls child positions and groups fit their contents. Those
adjustments do not count as edits. The page compares each layer’s position relative to the same origin as its
siblings. A move of the group leaves those positions alone, and a move sent before a fit still moves the group
by the intended distance. A layer stores its exact `place` when reversing a fit would lose precision.
When two people type, a measured box can change as their words merge. A new layer keeps any existing layer with its id. Text edits merge with newer words.
The page offers the unsaved words to copy if the combined text is too long.

Agents pass `rev` on edits and deletes. Setting `x`, `y`, `rotation`, `index` or `parentId` needs the current layer
`rev` and the destination’s `parentRev` on the op. Omit a new layer’s rev and the parent’s at top level or after
creating or editing it with its rev in this batch. Other fields merge unless edits conflict. Use `apply`’s
`revs[id] = { x, y, rev }` for the next edit: a fit can change all three. It has the layers the agent made or named by
their current rev, and no others, as a rev says that its agent has read the whole layer.

The agent’s `apply` sizes each text once per batch, at the last `set` that changes its `content` or `fontSize`. Giving a `width` or
`height` in that same `set` turns off automatic sizing. An earlier `set` of `width`, `height` or `x` determines the
starting box. A later `set` overrides only the properties it names. For example, setting `width` after adding two lines
keeps the extra height.

The box keeps its width as long as the words' estimated width fits in it, and gets that estimate otherwise, for new
words and a new `fontSize` alike. It never gets narrower. The height follows the number of lines and keeps any extra
room below them.

At most 2000 ops a batch and 10,000 nodes a design. See it with no shell: `pnpm app:stub frame`.
