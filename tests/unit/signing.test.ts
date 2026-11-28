// Keys for apps made on this device (src/lib/signing.ts): an unsigned app gets a new Ed25519 key when it is installed.
// Playwright's WebKit on Linux fails about one Ed25519 generateKey in 130 with an OperationError, which made a dropped
// app fail to install in the iPhone tests now and then; a new key is tried instead, a few times at most, and any other
// error is said as it is.
import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { createSigningKey, hasKey, newEd25519Pair } from "../../src/lib/signing";

const operationError = () => new DOMException("The operation failed for an operation-specific reason", "OperationError");

describe("a new signing key", () => {
  it("is tried again when the browser fails to make one with an OperationError", async () => {
    const real = () => crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"]);
    let calls = 0;
    const pair = await newEd25519Pair(async () => (++calls < 3 ? Promise.reject(operationError()) : real()));
    expect(calls).toBe(3);
    expect(pair.privateKey.algorithm.name).toBe("Ed25519");
  });

  it("gives up after five OperationErrors, and says any other error at once", async () => {
    let calls = 0;
    await expect(newEd25519Pair(async () => (calls++, Promise.reject(operationError())))).rejects.toThrow(/operation-specific/);
    expect(calls).toBe(5);
    calls = 0;
    await expect(newEd25519Pair(async () => (calls++, Promise.reject(new DOMException("No Ed25519 here", "NotSupportedError"))))).rejects.toThrow("No Ed25519 here");
    expect(calls).toBe(1);
  });

  it("is kept on this device as its did:key", async () => {
    const did = await createSigningKey();
    expect(did).toMatch(/^did:key:z/);
    expect(await hasKey(did)).toBe(true);
  });
});
