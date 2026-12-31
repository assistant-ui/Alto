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
| `group` | none: its box fits its children |
| `line` | none: a segment from (0, 0) to (`width`, 0), turned by `rotation` |
| `path` | `points`: `{ x, y, in?, out? }` anchors with optional curve handles, and `closed` |
| `text` | `content`, `fontFamily` (`sans`, `serif`, `mono`), `fontSize`, `fontWeight` (100 to 900), `align` (`left`, `center`, `right`) |

## Ops

`parseOps` in `shared/model/serialize.ts` reads each one:

- `{ "type": "create", "node": <a whole node> }` adds it, or replaces the node with that id.
- `{ "type": "set", "id": "...", "props": { ... } }` changes some of a node's fields (not `id` or `type`).
- `{ "type": "delete", "id": "..." }` removes one node. Delete its children in the same batch, or the batch is refused.

When an agent changes a text's `content` or `fontSize` without giving a `width` or `height`, `apply` sizes the box once
per batch. It scales the width for the same words and estimates it for new words or a box that was much too narrow
or wide. The width never shrinks. The height follows the number of lines and keeps any extra room below them.

At most 2000 ops a batch and 10,000 nodes a design. See it with no shell: `pnpm app:stub frame`.
