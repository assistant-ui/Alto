// node --test workers/dashboard/sign-in-return.test.ts
// A callback that comes again, through aui-auth's own login and callback: the code was spent by the first one, so
// accounts refuses it; the error page then sends someone signed in on to the sign-in's destination, and only them.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createAuth, tokenCookieNames } from "aui-auth";
import { afterSignInError, isSpentSignInError, withSignInReturn } from "./sign-in-return.ts";

const ORIGIN = "https://appos.example";
const ISSUER = "https://accounts.example";
const CLIENT = "appos-test";

function auth(tokenAnswer: () => Response) {
  return createAuth({
    issuer: ISSUER,
    clientId: CLIENT,
    errorPath: "/",
    fetch: async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname.endsWith("/token")) return tokenAnswer();
      return new Response("not here", { status: 404 });
    },
  });
}

/** aui-auth's login for `back`, then its callback as accounts sends the browser back: the request and its cookies. */
async function callbackFor(a: ReturnType<typeof createAuth>, back: string): Promise<Request> {
  const login = await a.handle(new Request(`${ORIGIN}/api/auth/login?return=${encodeURIComponent(back)}`));
  assert.equal(login?.status, 302);
  const state = new URL(login!.headers.get("location")!).searchParams.get("state")!;
  const cookie = login!.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const q = new URLSearchParams({ code: "spent", state, iss: `${ISSUER}/api/auth` });
  return new Request(`${ORIGIN}/api/auth/callback?${q}`, { headers: { cookie } });
}

const accessCookie = (r: Request) => tokenCookieNames(r, CLIENT).accessToken;

test("a spent code's callback sends the error page the sign-in's destination; signed in, it goes there", async () => {
  const a = auth(() => Response.json({ error: "invalid_grant", error_description: "code already used" }, { status: 400 }));
  const req = await callbackFor(a, "/f/simon/notes?x=1");
  const res = withSignInReturn(req, (await a.handle(req))!, accessCookie(req));
  assert.equal(res.status, 302);
  const to = new URL(res.headers.get("location")!);
  assert.equal(to.origin + to.pathname, `${ORIGIN}/`);
  assert.equal(to.searchParams.get("return"), "/f/simon/notes?x=1");
  assert.ok(isSpentSignInError(to.search));
  assert.equal(afterSignInError(to.search, true), "/f/simon/notes?x=1");
  // Not signed in after all: the landing page, with the error and without the destination.
  assert.equal(afterSignInError(to.search, false), `/home?error=${to.searchParams.get("error")}`);
});

test("Back onto a callback whose flow cookie is gone: signed in, Home", async () => {
  const a = auth(() => assert.fail("no code exchange without the flow cookie"));
  const req = await callbackFor(a, "/");
  const bare = new Request(req.url);
  const res = withSignInReturn(bare, (await a.handle(bare))!, accessCookie(bare));
  const to = new URL(res.headers.get("location")!);
  assert.equal(to.searchParams.get("error"), "invalid_state");
  assert.equal(to.searchParams.get("return"), null);
  assert.equal(afterSignInError(to.search, true), "/");
});

test("other sign-in errors stay errors, signed in or not", () => {
  assert.equal(isSpentSignInError("?error=access_denied"), false);
  assert.equal(afterSignInError("?error=access_denied&return=/a", true), "/?error=access_denied");
  assert.equal(afterSignInError("?error=access_denied&return=/a", false), "/home?error=access_denied");
  assert.equal(afterSignInError("?install=x", true), "/?install=x");
});

test("the destination stays on this origin", () => {
  for (const back of ["//evil.example/x", "https://evil.example/", "/\\evil.example"]) {
    assert.equal(afterSignInError(`?error=invalid_state&return=${encodeURIComponent(back)}`, true), "/");
  }
});

test("a flow cookie that isn't aui-auth's adds no destination", async () => {
  const a = auth(() => Response.json({ error: "invalid_grant" }, { status: 400 }));
  const req = await callbackFor(a, "/a/x");
  const res = (await a.handle(req))!;
  const state = new URL(req.url).searchParams.get("state")!;
  const flow = `${accessCookie(req).replace(/at$/, "")}flow.${state}`;
  assert.match(req.headers.get("cookie")!, new RegExp(`(^|; )${flow.replace(/\./g, "\\.")}=`));
  const forged = new Request(req.url, { headers: { cookie: `${req.headers.get("cookie")}; ${flow}=not-json` } });
  // The request's own flow cookie comes first and is read; a garbled one alone gives nothing.
  const only = new Request(req.url, { headers: { cookie: `${flow}=not-json` } });
  assert.equal(new URL(withSignInReturn(forged, res, accessCookie(req)).headers.get("location")!).searchParams.get("return"), "/a/x");
  assert.equal(new URL(withSignInReturn(only, res, accessCookie(req)).headers.get("location")!).searchParams.get("return"), null);
});

test("a callback that signed someone in is left as it was", async () => {
  const ok = new Response(null, { status: 302, headers: { location: `${ORIGIN}/` } });
  const req = new Request(`${ORIGIN}/api/auth/callback?code=c&state=s`);
  assert.equal(withSignInReturn(req, ok, "aui.at"), ok);
});
