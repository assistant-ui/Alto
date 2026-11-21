// Who sees the App Store (dashboard/store.ts): which paths are gated, and
// who counts as an assistant-ui account.
import type { Session } from "aui-auth";
import { describe, expect, it } from "vitest";
import { isStoreMember, isStorePath } from "../../dashboard/store.ts";

function session(over: { email?: string | null; orgs?: { id: string; slug: string; role: string }[]; staff?: boolean; orgsMore?: boolean } = {}) {
  const orgs = over.orgs ?? [];
  return {
    user: { id: "u1", email: over.email === undefined ? "a@example.com" : over.email, name: "A", image: null },
    orgs,
    org: orgs[0] ?? null,
    staff: over.staff ?? false,
    scope: [],
    accessToken: "at",
    expiresAt: Date.now() + 60_000,
    principal: { orgsMore: over.orgsMore ?? false },
  } as unknown as Session;
}

describe("isStorePath", () => {
  it("gates the catalog and store-only apps", () => {
    expect(isStorePath("/apps/catalog.json")).toBe(true);
    expect(isStorePath("/apps/riff/riff.swbn")).toBe(true);
    expect(isStorePath("/apps/riff/updates.json")).toBe(true);
    expect(isStorePath("/apps/riff")).toBe(true);
  });
  it("sees through encoding, case and repeated slashes", () => {
    expect(isStorePath("/apps/%63atalog.json")).toBe(true);
    expect(isStorePath("/apps//riff/riff.swbn")).toBe(true);
    expect(isStorePath("/APPS/Riff/riff.swbn")).toBe(true);
    expect(isStorePath("/apps/%72iff/updates.json")).toBe(true);
  });
  it("leaves Docs, Draw and the dashboard's own routes public", () => {
    expect(isStorePath("/apps/docs/docs.swbn")).toBe(false);
    expect(isStorePath("/apps/draw/updates.json")).toBe(false);
    expect(isStorePath("/apps/store")).toBe(false);
    expect(isStorePath("/apps/abc123")).toBe(false);
    expect(isStorePath("/")).toBe(false);
  });
});

describe("isStoreMember", () => {
  it("lets in @assistant-ui.com accounts", () => {
    expect(isStoreMember(session({ email: "simon@assistant-ui.com" }))).toBe(true);
    expect(isStoreMember(session({ email: " Harry@Assistant-UI.com " }))).toBe(true);
  });
  it("lets in staff", () => {
    expect(isStoreMember(session({ staff: true }))).toBe(true);
  });
  it("turns away other emails, look-alikes and no email", () => {
    for (const email of [
      "a@example.com",
      "a@sub.assistant-ui.com",
      "a@assistant-ui.com.evil.com",
      "a@assistant-ui.co",
      "assistant-ui.com@evil.com",
      "@assistant-ui.com",
      "",
      null,
    ]) {
      expect(isStoreMember(session({ email })), String(email)).toBe(false);
    }
  });
  it("doesn't count organization membership", () => {
    expect(isStoreMember(session({ orgs: [{ id: "o", slug: "assistant-ui", role: "member" }] }))).toBe(false);
  });
});
