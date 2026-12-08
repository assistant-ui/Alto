// Baseline's atproto spaces pilot (apps/baseline/backend/src/space.ts) through env.appos.atproto as the cloud gives it:
// the account (cloud/atproto-client.ts) over the fake Atmosphere (tests/fake-atproto.ts). The owner turns the space
// on, notes go into their author's own repo in it, the file's people become its members on the owner's next call, and
// with the pilot off nothing reaches the PDS and the notes stay as they are.
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import { Keyset, buildClientMetadata, generateClientAssertionKey } from "@atcute/oauth-node-client";
import { AtprotoAccountCore, type AtprotoStore } from "../../cloud/atproto-client";
import { ATPROTO_CALLBACK_PATH, TEST_ATPROTO_CLIENT, TEST_ATPROTO_DOH, TEST_ATPROTO_PLC, clientMetadataInput, scopeOfClientPath } from "../../cloud/atproto";
import { keysKey, openKey, sealKey } from "../../cloud/ai-keys";
import { parseAtproto } from "../../src/lib/swbn/manifest";
import { NOTE_COLLECTION, NoteSpace, spaceCommands, type Atproto } from "../../apps/baseline/backend/src/space";
import { createFakeAtproto } from "../fake-atproto";
import manifest from "../../apps/baseline/manifest.json";

const SECRET = "YXBwb3MtdGVzdC1haS1rZXlzLXNlY3JldC0zMmJ5dGU=";
const APP = manifest.appos.did;
const declared = parseAtproto(manifest.appos.atproto)!;
const OWNER = { user: "simon", roles: ["owner"] };
const EDITOR = { user: "bob", roles: ["editor"] };
const BOB = "did:plc:bbbbbbbbbbbbbbbbbbbbbbbb";

async function setup(pilot: boolean) {
  const key = await generateClientAssertionKey("k1", "ES256");
  const aes = await keysKey(SECRET);
  const data = new Map<string, unknown>();
  const store: AtprotoStore = { get: (k) => structuredClone(data.get(k)) as never, put: (k, v) => void data.set(k, structuredClone(v)), delete: (k) => void data.delete(k) };
  const fake = createFakeAtproto({
    async clientMetadata(clientId) {
      return buildClientMetadata(clientMetadataInput(TEST_ATPROTO_CLIENT, [TEST_ATPROTO_CLIENT], scopeOfClientPath(new URL(clientId).pathname)!) as never, new Keyset([key])) as never;
    },
  });
  const core = new AtprotoAccountCore({
    store,
    seal: (p) => sealKey(aes, "atproto:simon", p),
    open: (s) => openKey(aes, "atproto:simon", s),
    client: { kind: "confidential", key, origin: TEST_ATPROTO_CLIENT, redirectOrigins: [TEST_ATPROTO_CLIENT] },
    plc: TEST_ATPROTO_PLC,
    doh: TEST_ATPROTO_DOH,
    fetch: fake.fetch as typeof fetch,
    spacesPilot: (app) => pilot && app === APP,
  });
  core.setPolicies("simon", { [APP]: { allowed: true, ...declared } });
  const started = (await core.startConnect("simon", `${TEST_ATPROTO_CLIENT}${ATPROTO_CALLBACK_PATH}`, { identifier: fake.handle })) as { url: string };
  const back = new URL((await fake.fetch(started.url, { redirect: "manual" })).headers.get("location")!);
  await core.finishConnect("simon", back.searchParams);
  // env.appos.atproto for whoever is calling: the owner's goes through the account; bob is only someone with a DID.
  const owner: Atproto = {
    async whoami() {
      const r = await core.call({ app: APP, declared }, { whoami: true });
      return "whoami" in r ? r.whoami : null;
    },
    async fetchHandler(path, init = {}) {
      const r = await core.call({ app: APP, declared }, { method: init.method ?? "GET", path, headers: Object.fromEntries(new Headers(init.headers)), body: (init.body as string | undefined) ?? null });
      if ("refused" in r) return Response.json({ error: r.refused, message: r.message }, { status: 403 });
      return new Response("ok" in r ? r.ok.body : "{}", { status: "ok" in r ? r.ok.status : 200 });
    },
  };
  const bobCalls: string[] = [];
  const bob: Atproto = {
    whoami: async () => ({ did: BOB }),
    fetchHandler: async (path) => {
      bobCalls.push(path);
      return Response.json({ error: "InvalidToken" }, { status: 401 });
    },
  };
  let calling = owner;
  const db = new DatabaseSync(":memory:");
  // Who the file has now (env.appos.members()): bob is an editor until a test changes it.
  const roles: Record<string, string> = { bob: "editor" };
  const space = new NoteSpace((q, ...b) => db.prepare(q).all(...(b as never[])) as Record<string, unknown>[], () => calling, async () => ({ roles }));
  return { fake, space, bobCalls, roles, as: (who: "owner" | "bob") => (calling = who === "owner" ? owner : bob) };
}

describe("Baseline's notes in an atproto space (pilot)", () => {
  it("the owner turns it on; notes go into their author's repo in it, and the file's people become members", async () => {
    const { fake, space, bobCalls, as } = await setup(true);
    const ref = await space.turnOn(OWNER);
    expect(ref).toMatch(new RegExp(`^at:space/${fake.did}/com.assistant-ui.appos.baseline.notes/`));
    expect(space.ref).toBe(ref);
    await space.added({ id: 1, text: "First", at: Date.UTC(2026, 11, 8) }, OWNER);
    expect([...fake.spaceRecords.values()].map((r) => r.value)).toEqual([{ $type: NOTE_COLLECTION, text: "First", createdAt: "2026-12-08T00:00:00.000Z" }]);
    // bob, an editor, adds a note: his own PDS refuses here, the note stays in the file, and appOS now knows his DID.
    as("bob");
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    await space.added({ id: 2, text: "Bob's", at: 0 }, EDITOR);
    expect(log).toHaveBeenCalledWith("baseline-space", "add", "InvalidToken", expect.any(String));
    log.mockRestore();
    // The owner's next call makes bob a member who writes.
    as("owner");
    await space.added({ id: 3, text: "Third", at: 0 }, OWNER);
    expect(fake.spaces.get(ref)?.members).toEqual([{ did: BOB, read: true, write: true }]);
    // The author's remove deletes their record; someone else's leaves it.
    as("bob");
    bobCalls.length = 0;
    await space.removed(1, EDITOR);
    expect(bobCalls).toEqual([]);
    expect(fake.spaceRecords.size).toBe(2);
    as("owner");
    await space.removed(1, OWNER);
    expect([...fake.spaceRecords.values()].map((r) => r.value.text)).toEqual(["Third"]);
    // On already: the same space.
    expect(await space.turnOn(OWNER)).toBe(ref);
  });

  it("follows the file's roles: a demoted member stops writing, and a removed one stops being a member", async () => {
    const { fake, space, roles, as } = await setup(true);
    const ref = await space.turnOn(OWNER);
    as("bob");
    vi.spyOn(console, "error").mockImplementation(() => {});
    await space.added({ id: 1, text: "Bob's", at: 0 }, EDITOR);
    as("owner");
    await space.added({ id: 2, text: "a", at: 0 }, OWNER);
    expect(fake.spaces.get(ref)?.members).toEqual([{ did: BOB, read: true, write: true }]);
    roles.bob = "viewer";
    await space.added({ id: 3, text: "b", at: 0 }, OWNER);
    expect(fake.spaces.get(ref)?.members).toEqual([{ did: BOB, read: true, write: false }]);
    delete roles.bob;
    await space.added({ id: 4, text: "c", at: 0 }, OWNER);
    expect(fake.spaces.get(ref)?.members).toEqual([]);
    vi.restoreAllMocks();
  });

  it("is turned on by the file's owner's command, which the page's state then shows", async () => {
    const { space } = await setup(true);
    const state: { space?: string | null } = {};
    const { space: command } = spaceCommands(space, state);
    await expect(command.call({ caller: { auth: "bob", claims: { roles: ["editor"] } } })).rejects.toMatchObject({ code: "forbidden" });
    expect(state.space).toBeUndefined();
    const out = await command.call({ caller: { auth: "simon", claims: { roles: ["owner"] } } });
    expect(state.space).toBe(out.space);
    expect(space.ref).toBe(out.space);
  });

  it("with Baseline out of the pilot: turning it on is refused, and a note never reaches the PDS", async () => {
    const { fake, space } = await setup(false);
    await expect(space.turnOn(OWNER)).rejects.toMatchObject({ code: "scope" });
    expect(space.ref).toBeNull();
    await space.added({ id: 1, text: "Still kept", at: 0 }, OWNER);
    expect(fake.spaces.size + fake.spaceRecords.size).toBe(0);
  });
});
