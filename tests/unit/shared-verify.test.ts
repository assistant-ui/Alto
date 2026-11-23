// One sign-in verifier shared between requests: a verifier whose key load was left behind by a request that ended
// throws forever; sharedVerify replaces it and says "unavailable" (not "signed out") when it can't.
import { describe, expect, it } from "vitest";
import { SignInUnavailable, sharedVerify, type AuthAdapter } from "../../cloud/auth";

const ada = { id: "u_ada", name: "Ada Example" };

describe("sharedVerify", () => {
  it("keeps one adapter while it works, and holds each request until its verify is done", async () => {
    let made = 0;
    const kept: Promise<unknown>[] = [];
    const verify = sharedVerify(() => (made++, { verify: async (t) => (t === "good" ? ada : null) }) as AuthAdapter);
    expect(await verify("good", (p) => kept.push(p))).toEqual(ada);
    expect(await verify("bad", (p) => kept.push(p))).toBeNull();
    expect(made).toBe(1);
    expect(kept).toHaveLength(2);
    await Promise.all(kept);
  });

  it("a verifier that throws is replaced by a new one, which the next requests share", async () => {
    let made = 0;
    const retried: string[] = [];
    const dead = "This promise was created by a request that has since ended, so it can never settle.";
    const verify = sharedVerify(
      () => {
        const n = ++made;
        return { verify: async () => (n === 1 ? Promise.reject(new Error(dead)) : ada) } as AuthAdapter;
      },
      (e) => retried.push(e),
    );
    const kept: Promise<unknown>[] = [];
    expect(await verify("t", (p) => kept.push(p))).toEqual(ada);
    expect(retried).toEqual([dead]);
    expect(made).toBe(2);
    expect(await verify("t", () => {})).toEqual(ada);
    expect(made).toBe(2);
    // The kept promises never reject (waitUntil must not see a rejection).
    await expect(Promise.all(kept)).resolves.toBeDefined();
  });

  it("when the new one throws too: SignInUnavailable, and the next request tries again", async () => {
    let up = false;
    const verify = sharedVerify(() => ({ verify: async () => (up ? ada : Promise.reject(new Error("keys didn't load"))) }) as AuthAdapter);
    await expect(verify("t", () => {})).rejects.toBeInstanceOf(SignInUnavailable);
    up = true;
    expect(await verify("t", () => {})).toEqual(ada);
  });
});
