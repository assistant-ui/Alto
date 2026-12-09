// Who may be an app frame's shell: appOS shells, embedding sites, or nobody.
import { describe, expect, it } from "vitest";
import { frameParent } from "../../sandbox/src/frame-policy";

const SHELLS = ["https://appos.assistant-ui.workers.dev", "http://localhost:10031"];
const SUFFIXES = ["apps.auiusercontent.com", "localhost"];
const APP = "https://abc.apps.auiusercontent.com";
const decide = (chain: string[] | undefined, referrer?: string) => frameParent(chain, referrer, SHELLS, SUFFIXES);

describe("frameParent", () => {
  it("trusts appOS shells", () => {
    expect(decide(["https://appos.assistant-ui.workers.dev"])).toEqual({ origin: "https://appos.assistant-ui.workers.dev", trusted: true });
    // Without ancestorOrigins, a shell is still known by the referrer.
    expect(decide(undefined, "http://localhost:10031/apps/x")).toEqual({ origin: "http://localhost:10031", trusted: true });
  });

  it("lets any https site, or localhost or 127.0.0.1, embed", () => {
    expect(decide(["https://docs.example.com"])).toEqual({ origin: "https://docs.example.com", trusted: false });
    expect(decide(["https://mac-mini.taile68139.ts.net:10090"])).toMatchObject({ trusted: false });
    expect(decide(["http://localhost:10081"])).toMatchObject({ trusted: false });
    expect(decide(["http://127.0.0.1:5173", "https://top.example"])).toMatchObject({ trusted: false });
  });

  it("refuses plain http sites", () => {
    expect(decide(["http://example.com"])).toHaveProperty("refused");
  });

  it("refuses an app inside another app, from appOS or anywhere", () => {
    expect(decide([APP, "https://appos.assistant-ui.workers.dev"])).toMatchObject({ appAncestor: true });
    expect(decide(["https://site.example", APP, "https://appos.assistant-ui.workers.dev"])).toMatchObject({ appAncestor: true });
    expect(decide(["http://xyz.localhost:10032"])).toMatchObject({ appAncestor: true });
  });

  it("refuses an embed with appOS above it: it would share appOS's storage", () => {
    expect(decide(["https://site.example", "https://appos.assistant-ui.workers.dev"])).toHaveProperty("refused");
  });

  it("needs the whole chain for an embed", () => {
    expect(decide(undefined, "https://docs.example.com/page")).toMatchObject({ refused: expect.stringContaining("ancestorOrigins") });
    expect(decide(undefined, undefined)).toHaveProperty("refused");
  });
});
