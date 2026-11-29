// Who sees the App Store (dashboard/store.ts): which paths are gated, and
// who counts as a member: staff, or a verified email at assistant-ui.com or
// on the list.
import type { Session } from "aui-auth";
import { describe, expect, it } from "vitest";
import { isStoreMember, isStorePath } from "../../dashboard/store.ts";

function session(
  over: { email?: string | null; emailVerified?: boolean; orgs?: { id: string; slug: string; role: string }[]; staff?: boolean; orgsMore?: boolean } = {},
) {
  const orgs = over.orgs ?? [];
  return {
    user: { id: "u1", email: over.email === undefined ? "a@example.com" : over.email, name: "A", image: null },
    orgs,
    org: orgs[0] ?? null,
    staff: over.staff ?? false,
    scope: [],
    accessToken: "at",
    expiresAt: Date.now() + 60_000,
    principal: { orgsMore: over.orgsMore ?? false, claims: over.emailVerified === undefined ? {} : { email_verified: over.emailVerified } },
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
  it("lets in verified @assistant-ui.com accounts", () => {
    expect(isStoreMember(session({ email: "member@assistant-ui.com", emailVerified: true }))).toBe(true);
    expect(isStoreMember(session({ email: " Member@Assistant-UI.com ", emailVerified: true }))).toBe(true);
  });
  it("turns away an @assistant-ui.com email that isn't verified", () => {
    for (const emailVerified of [false, undefined]) {
      expect(isStoreMember(session({ email: "member@assistant-ui.com", emailVerified })), String(emailVerified)).toBe(false);
    }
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
      expect(isStoreMember(session({ email, emailVerified: true })), String(email)).toBe(false);
    }
  });
  it("doesn't count organization membership", () => {
    expect(isStoreMember(session({ emailVerified: true, orgs: [{ id: "o", slug: "assistant-ui", role: "member" }] }))).toBe(false);
  });

  const list = "friend@example.com, Other.Friend@Example.org";

  it("lets in a listed verified email, in any case and spacing", () => {
    for (const email of ["friend@example.com", " Friend@Example.COM ", "other.friend@example.org"]) {
      expect(isStoreMember(session({ email, emailVerified: true }), list), email).toBe(true);
    }
    expect(isStoreMember(session({ email: "friend@example.com", emailVerified: true }), " FRIEND@example.com ,")).toBe(true);
  });
  it("turns away a listed email that isn't verified", () => {
    for (const emailVerified of [false, undefined]) {
      expect(isStoreMember(session({ email: "friend@example.com", emailVerified }), list), String(emailVerified)).toBe(false);
    }
  });
  it("turns away unlisted emails, partial matches and no email", () => {
    for (const email of [
      "stranger@example.com",
      "friend@example.co",
      "riend@example.com",
      "friend@example.com.evil.com",
      "afriend@example.com",
      "friend",
      "example.com",
      "",
      null,
    ]) {
      expect(isStoreMember(session({ email, emailVerified: true }), list), String(email)).toBe(false);
    }
  });
  it("changes nothing for anyone when the list is unset, empty or only separators", () => {
    for (const extra of [undefined, "", " , ", ","]) {
      expect(isStoreMember(session({ email: "member@assistant-ui.com", emailVerified: true }), extra)).toBe(true);
      expect(isStoreMember(session({ staff: true }), extra)).toBe(true);
      expect(isStoreMember(session({ email: "friend@example.com", emailVerified: true }), extra)).toBe(false);
      expect(isStoreMember(session({ email: "", emailVerified: true }), extra)).toBe(false);
      expect(isStoreMember(session({ email: null, emailVerified: true }), extra)).toBe(false);
    }
  });
});
