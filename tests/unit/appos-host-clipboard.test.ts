// @vitest-environment happy-dom
// appos-host's "clipboard" permission (packages/appos-host/src/embed.ts): an embedded app that declares clipboard-read
// (appos.permissions) gets it in its frame only when the page grants it, by default after asking the visitor, as
// appOS's own shell asks.
import { describe, expect, it, vi } from "vitest";
import { embedApp, type PermissionRequest, type Permissions } from "../../packages/appos-host/src/embed";
import { didKeyFor } from "../../src/lib/swbn/identity";
import { signBundle, webCryptoSigner } from "../../src/lib/swbn/integrity";
import { packFiles } from "../../src/lib/pack";

async function app(permissions?: string[]) {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const did = didKeyFor(raw);
  const manifest = JSON.stringify({ name: "Paste", appos: { did, ...(permissions ? { permissions } : {}) } });
  const wbn = packFiles([
    { path: "/index.html", body: '<!doctype html><link rel="manifest" href="/manifest.json"><title>Paste</title>' },
    { path: "/manifest.json", body: manifest },
  ]);
  return signBundle(wbn, did, [webCryptoSigner(pair.privateKey, raw)]);
}

/** Embeds `bytes` and resolves with the frame's allow once it starts booting, and the requests the page answered. */
async function embed(bytes: Uint8Array, options: { permissions?: Permissions; answer?: boolean } = {}) {
  const iframe = document.createElement("iframe");
  document.body.append(iframe);
  const requests: PermissionRequest[] = [];
  const handle = embedApp(iframe, {
    src: bytes,
    sandbox: "http://{key}.localhost:10032",
    permissions: options.permissions,
    onPermissionRequest: options.answer === undefined ? undefined : (r) => (requests.push(r), options.answer!),
  });
  await vi.waitFor(() => expect(iframe.getAttribute("src")).toMatch(/boot\.html$/), { timeout: 5000 });
  const allow = iframe.allow;
  handle.destroy();
  return { allow, requests: requests.map((r) => r.capability) };
}

describe("an embed's clipboard permission", () => {
  it("asks first by default, and gives the frame clipboard-read only on a yes", async () => {
    const bytes = await app(["clipboard-read"]);
    expect(await embed(bytes, { answer: true })).toEqual({ allow: expect.stringContaining("clipboard-read"), requests: ["clipboard"] });
    const no = await embed(bytes, { answer: false });
    expect(no.allow).not.toContain("clipboard-read");
    expect(no.requests).toEqual(["clipboard"]);
    // No one to ask: a "prompt" is a no.
    expect((await embed(bytes)).allow).not.toContain("clipboard-read");
  });

  it("follows the page's own answer without asking", async () => {
    const bytes = await app(["clipboard-read"]);
    expect(await embed(bytes, { permissions: { clipboard: "granted" }, answer: false })).toEqual({ allow: expect.stringContaining("clipboard-read"), requests: [] });
    expect((await embed(bytes, { permissions: { clipboard: "denied" }, answer: true })).allow).not.toContain("clipboard-read");
  });

  it("never asks for an app that doesn't declare it", async () => {
    expect(await embed(await app(), { answer: true })).toEqual({ allow: expect.not.stringContaining("clipboard-read"), requests: [] });
  });
});
