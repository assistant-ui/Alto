// node --test workers/dashboard/src/lib/swbn/sign-in-providers.test.ts
// The provider list an app's relay takes `authorize` on (workers/relay authorizeUrl, the shell's dbcr.ts): read from the
// documents appOS serves, and closed when the entry is missing, misnamed or another DID's.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { signInAllowed, signInProviders } from "./identity.ts";

const doc = (app: string) => JSON.parse(readFileSync(new URL(`../../../public/apps/${app}/did.json`, import.meta.url), "utf8"));
const GOOGLE = new URL("https://accounts.google.com/o/oauth2/v2/auth?client_id=x");
const OTHER = new URL("https://evil.example.com/auth");

test("Mail's and Calendar's documents list Google, and only Google", () => {
  for (const app of ["mail", "calendar"]) {
    const d = doc(app);
    const providers = signInProviders(d, d.id);
    assert.deepEqual(providers, ["https://accounts.google.com"], app);
    assert.equal(signInAllowed(providers, GOOGLE), true);
    assert.equal(signInAllowed(providers, OTHER), false);
  }
});

test("no entry, a misnamed one or another DID's document: no provider", () => {
  const d = doc("mail");
  const without = { ...d, service: d.service.filter((e: { type: string }) => e.type !== "AppOSSignIn") };
  const misnamed = { ...d, service: d.service.map((e: { type: string }) => (e.type === "AppOSSignIn" ? { ...e, type: "AppOSRelay" } : e)) };
  for (const [what, providers] of [
    ["no entry", signInProviders(without, d.id)],
    ["misnamed", signInProviders(misnamed, d.id)],
    ["another DID's", signInProviders(d, "did:web:example.com:apps:mail")],
    ["no document", signInProviders(null, d.id)],
  ] as const) {
    assert.deepEqual(providers, [], what);
    assert.equal(signInAllowed(providers, GOOGLE), false, what);
  }
});
