// node --test apps/docs/backend/src/doc.test.ts
// Two people reorder one Docs document at once (doc.ts: diff on each page, apply on the file). Each page sends what
// differs from the document it had; the file applies the edits as they arrive, and each page lays its own edit, until
// answered, over what the file has. Both pages end on the file's order, and a move by one isn't undone by the other's.
import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, diff, movedIds, type Block, type Doc, type Edit } from "./doc.ts";

const blk = (id: string): Block => ({ id, type: "paragraph", text: id });
const doc = (ids: string): Doc => ({ title: "", blocks: Object.fromEntries([...ids].map((id) => [id, blk(id)])), order: [...ids] });
/** A page's list of blocks: the document's, in its order (the same objects, as the editor hands them back). */
const blocks = (d: Doc) => d.order.map((id) => d.blocks[id]!);
/** `d`'s blocks reordered as `ids`, with a new block for an id it lacks. */
const as = (d: Doc, ids: string) => [...ids].map((id) => d.blocks[id] ?? blk(id));
const order = (d: Doc) => d.order.join("");
const after = (d: Doc, ...edits: Edit[]) => {
  const next = structuredClone(d);
  for (const e of edits) apply(next, e);
  return next;
};

/**
 * Both pages start from `base`; page A's edit reaches the file first, then B's. Each page shows the file's document
 * with its own edit laid over until the file answers it: A once it has both (B's arrived after its own was answered),
 * B as soon as it has A's. The file's order, and what each page shows, after both.
 */
function together(base: Doc, a: Block[], b: Block[]) {
  const ea = diff(blocks(base), a);
  const eb = diff(blocks(base), b);
  const file = after(base, ea, eb);
  return { file: order(file), pageA: order(after(file)), pageB: order(after(after(base, ea), eb)), ea, eb, reversed: order(after(base, eb, ea)) };
}

test("one move places only the block that moved", () => {
  const base = doc("abcde");
  const edit = diff(blocks(base), as(base, "dabce"));
  assert.deepEqual(edit.place, [{ id: "d", after: null }]);
  assert.equal(order(after(base, edit)), "dabce");
  // A swap places only the lower block, after the other.
  assert.deepEqual(diff(blocks(base), as(base, "acbde")).place, [{ id: "b", after: "c" }]);
  assert.deepEqual([...movedIds(blocks(base), as(base, "acbde"))], ["b"]);
});

test("two people reorder different blocks at once: both moves stay, in either order of arrival, on both pages", () => {
  const base = doc("abcde");
  // A moves a below b; B moves e above d.
  const r = together(base, as(base, "bacde"), as(base, "abced"));
  assert.equal(r.file, "baced");
  assert.equal(r.pageA, r.file);
  assert.equal(r.pageB, r.file);
  assert.equal(r.reversed, r.file);
});

test("two people move the same block at once: the later edit wins, and both pages show it", () => {
  const base = doc("abcde");
  // A moves e first; B moves it below b. B's arrives last.
  const r = together(base, as(base, "eabcd"), as(base, "abecd"));
  assert.equal(r.file, "abecd");
  assert.equal(r.pageA, r.file);
  assert.equal(r.pageB, r.file);
});

test("a move and an insert at once: both stay, in either order of arrival", () => {
  const base = doc("abcde");
  // A moves a to the end; B adds x below b.
  const r = together(base, as(base, "bcdea"), as(base, "abxcde"));
  assert.equal(r.file, "bxcdea");
  assert.equal(r.pageB, r.file);
  assert.equal(r.reversed, r.file);
});

test("a move and a delete at once: the block goes and the move stays, in either order of arrival", () => {
  const base = doc("abcde");
  // A moves a below d; B deletes c.
  const r = together(base, as(base, "bcdae"), as(base, "abde"));
  assert.equal(r.file, "bdae");
  assert.equal(r.pageA, r.file);
  assert.equal(r.pageB, r.file);
  // A's anchor (d) is still there, so the order of arrival doesn't matter.
  assert.equal(r.reversed, r.file);
});

test("an edit with nothing moved leaves the document's order as the same array", () => {
  const base = doc("abc");
  const was = base.order;
  apply(base, diff(blocks(base), [base.blocks.a!, { ...base.blocks.b!, text: "changed" }, base.blocks.c!]));
  assert.equal(base.order, was);
});
