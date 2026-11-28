// appOS's tokens where an app could read them (cloud/token.ts jwtsIn, isPlatformJwt): AppEntry refuses a request at a
// file's address that carries one, or an accounts token, however it was written (the AUI-497 re-review's shapes),
// and lets an app's own credentials through. tests/cloud/workspace-mcp.spec.ts runs the same at an open-web file.
import { describe, expect, it } from "vitest";
import { carriesPlatformToken, isPlatformJwt, jwtsIn } from "../../cloud/token";

const b64 = (s: string) => Buffer.from(s).toString("base64");
const b64url = (s: string) => Buffer.from(s).toString("base64url");
const jwt = (header: object, payload: object) => `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}.${b64url("signature-bytes")}`;

const ISSUERS = new Set(["https://appos.example", "appos-cloud", "https://accounts.example"]);
const workspace = jwt({ alg: "EdDSA", typ: "appos-workspace+jwt", kid: "k" }, { iss: "https://appos.example", sub: "ada" });
const app = jwt({ alg: "EdDSA", typ: "appos-app+jwt", kid: "k" }, { iss: "appos-cloud", sub: "ada" });
const accounts = jwt({ alg: "ES256", typ: "at+jwt", kid: "k" }, { iss: "https://accounts.example/api/auth", sub: "ada" });
const accountsBare = jwt({ alg: "ES256", typ: "at+jwt", kid: "k" }, { iss: "https://accounts.example/", sub: "ada" });
const foreign = jwt({ alg: "HS256", typ: "JWT" }, { iss: "https://idp.example", sub: "git" });
const foreignAt = jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://idp.example", sub: "git" });

describe("isPlatformJwt", () => {
  it("is appOS's types and the issuers named, nothing else", () => {
    expect(isPlatformJwt(workspace, ISSUERS)).toBe(true);
    expect(isPlatformJwt(app, ISSUERS)).toBe(true);
    // Accounts' own access tokens, as the device-login CLI holds them: by their issuer (<accounts>/api/auth, or bare).
    expect(isPlatformJwt(accounts, ISSUERS)).toBe(true);
    expect(isPlatformJwt(accountsBare, ISSUERS)).toBe(true);
    // Another host whose name only starts like the issuer's is not it.
    expect(isPlatformJwt(jwt({ alg: "ES256", typ: "at+jwt" }, { iss: "https://accounts.example.evil/api/auth" }), ISSUERS)).toBe(false);
    expect(isPlatformJwt(jwt({ alg: "x", typ: "APPOS-file+jwt" }, {}), ISSUERS)).toBe(true);
    expect(isPlatformJwt(foreign, ISSUERS)).toBe(false);
    expect(isPlatformJwt(foreignAt, ISSUERS)).toBe(false);
    expect(isPlatformJwt("a.b.c", ISSUERS)).toBe(false);
    expect(isPlatformJwt("not a token", ISSUERS)).toBe(false);
  });
});

describe("carriesPlatformToken", () => {
  for (const [label, text] of [
    ["a bearer", `Bearer ${workspace}`],
    ["scheme-less", workspace],
    ["Basic, the password", `Basic ${b64(`x:${workspace}`)}`],
    ["Basic, the user", `Basic ${b64(`${workspace}:x`)}`],
    ["a tab for the space", `Basic\t${b64(`x:${workspace}`)}`],
    ["two headers joined, Basic first", `Basic ${b64("git:pw")}, Bearer ${workspace}`],
    ["two headers joined, both Basic", `Basic ${b64("git:pw")}, Basic ${b64(`x:${workspace}`)}`],
    ["`Bearer <token>` as the Basic password", `Basic ${b64(`x:Bearer ${workspace}`)}`],
    ["Basic in base64url", `Basic ${b64url(`x:${workspace}`)}`],
    ["Basic without padding", `Basic ${b64(`x:${workspace}`).replace(/=+$/, "")}`],
    ["another scheme", `Token ${app}`],
    ["a query", `?service=git-upload-pack&access_token=${workspace}`],
    ["an accounts token in Basic", `Basic ${b64(`x:${accounts}`)}`],
  ] as const) {
    it(`finds one in ${label}`, () => expect(carriesPlatformToken(text, ISSUERS)).toBe(true));
  }

  for (const [label, text] of [
    ["an app's own Basic login", `Basic ${b64("git:the-apps-own-password")}`],
    ["a CodeStorage git token", `Basic ${b64("x:cs_9f8e7d6c5b4a39281706f5e4d3c2b1a0")}`],
    ["another issuer's JWT", `Basic ${b64(`git:${foreign}`)}`],
    ["another issuer's at+jwt as a bearer", `Bearer ${foreignAt}`],
    ["a dotted host name", "Basic example.com.au"],
    ["a query without one", "?service=git-upload-pack&ref=v1.2.3"],
  ] as const) {
    it(`finds none in ${label}`, () => expect(carriesPlatformToken(text, ISSUERS)).toBe(false));
  }

  it("finds each JWT-shaped string, in the text and in the base64 of its pieces", () => {
    expect(jwtsIn(`Basic ${b64(`x:${workspace}`)}, Bearer ${app}`).sort()).toEqual([app, workspace].sort());
  });
});
