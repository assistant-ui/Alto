// node --test apps/draw/test/take-in.test.mjs
// takeIn (backend/index.ts): the board's owner moves the strokes of the board Draw kept for a device file into the
// file's board. Strokes it has already, and ones that aren't strokes, are skipped; an editor or a viewer is refused.
// Draw runs on scripts/app-stub.mjs.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { StatewireClient } from "statewire";
import { StatewireHttp } from "statewire/http";
import { startStub } from "../../../scripts/app-stub.mjs";

const stroke = (id) => ({ id, color: "#111111", size: 0.004, points: [0.1, 0.1, 0.2, 0.2] });

let stub;
before(async () => (stub = await startStub("draw")));
after(() => stub?.close());

/** The page's Statewire client on the board, as `headers` says who it is (none: the owner). */
function page(headers = {}) {
  return new StatewireClient({
    transport: StatewireHttp({
      url: `${stub.url}/__appos/actor/stub/sw`,
      fetch: (input, init = {}) => fetch(input, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), ...headers } }),
    }),
  });
}
const stored = () => stub.storage.sql.exec(`SELECT id, by FROM strokes ORDER BY seq`).toArray().map((r) => `${r.id}:${r.by}`);

test("the owner's kept strokes go in once, as the owner's; what isn't a stroke is skipped", async () => {
  const owner = page();
  try {
    await owner.until();
    await owner.commands.takeIn([stroke("k1"), { id: "bad", color: "nope" }, stroke("k2")]);
    await owner.commands.takeIn([stroke("k2"), stroke("k3")]);
    const s = await owner.until((st) => st.strokes.length === 3);
    assert.deepEqual(s.strokes.map((x) => x.id), ["k1", "k2", "k3"]);
    const by = s.strokes[0].by;
    assert.ok(by && s.strokes.every((x) => x.by === by));
    assert.deepEqual(stored(), ["k1", "k2", "k3"].map((id) => `${id}:${by}`));
  } finally {
    owner.dispose();
  }
});

for (const [role, who] of [["editor", "an editor"], ["viewer", "a viewer"]]) {
  test(`${who} can't move a board in`, async () => {
    const other = page({ "x-appos-user": "someone", "x-appos-roles": role });
    try {
      await other.until();
      await assert.rejects(other.commands.takeIn([stroke(`by-${role}`)]), (e) => /owner/.test(e.message));
      assert.ok(!stored().some((x) => x.startsWith(`by-${role}:`)));
    } finally {
      other.dispose();
    }
  });
}
