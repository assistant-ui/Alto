// The dashboard Worker never sends accounts a refresh token it already exchanged (dashboard/renewal.ts, LIFE-3042).
// A stand-in accounts rotates refresh tokens with a 60-second grace and, like accounts, ends every sign-in of the
// person when a spent token comes back after it; a stand-in aui-auth renews from the request's cookies as aui-auth does.
import { describe, expect, test } from "vitest";
import { prepare, renewOnce, type RenewalStore } from "../../dashboard/renewal";

const AT = "__Host-aui.at";
const RT = "__Host-aui.rt";
const URL_ = "https://appos.example/apps/board/did-web/updates.json";

function jwt(exp: number) {
  const part = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `${part({ alg: "EdDSA" })}.${part({ exp: Math.floor(exp / 1000), sub: "simon" })}.sig`;
}

function world() {
  let clock = Date.parse("2026-11-24T03:49:50Z");
  const live = new Set<string>(["rt-0"]);
  const spent = new Map<string, { at: number; next: string; access: string }>();
  const log: string[] = [];
  let n = 0;
  let wiped = false;
  // accounts' refresh grant.
  const refresh = (token: string): { access: string; refresh: string } | "refused" => {
    log.push(token);
    if (wiped) return "refused";
    const was = spent.get(token);
    if (was) {
      if (clock - was.at <= 60_000) return { access: was.access, refresh: was.next };
      wiped = true; // reuse past the grace: every sign-in of the person ends
      live.clear();
      return "refused";
    }
    if (!live.has(token)) return "refused";
    live.delete(token);
    const next = `rt-${++n}`;
    const access = jwt(clock + 600_000);
    live.add(next);
    spent.set(token, { at: clock, next, access });
    return { access, refresh: next };
  };
  // aui-auth's resolve, as far as cookies go.
  const resolve = async (request: Request) => {
    const c = new Map((request.headers.get("cookie") ?? "").split("; ").filter(Boolean).map((p) => p.split("=") as [string, string]));
    const at = c.get(AT);
    const exp = at ? JSON.parse(atob(at.split(".")[1]!.replace(/-/g, "+").replace(/_/g, "/"))).exp * 1000 : 0;
    if (at && exp - clock > 60_000) return { session: { accessToken: at }, setCookies: [] as string[] };
    const rt = c.get(RT);
    if (!rt) return { session: null, setCookies: [] as string[] };
    await new Promise((done) => setTimeout(done, 5)); // accounts takes a moment
    const r = refresh(rt);
    if (r === "refused") return { session: null, setCookies: [`${AT}=; Max-Age=0`, `${RT}=; Max-Age=0`] };
    return { session: { accessToken: r.access }, setCookies: [`${AT}=${r.access}; Path=/; Max-Age=600`, `${RT}=${r.refresh}; Path=/; Max-Age=1209600`] };
  };
  const rows = new Map<string, string>();
  const store: RenewalStore = { get: async (id) => rows.get(id) ?? null, put: async (id, v) => void (rows.has(id) || rows.set(id, v)) };
  // The dashboard Worker's sessionOf: prepare, resolve, record.
  const worker = async (cookie: string, useRecord = true) => {
    const req = new Request(URL_, { headers: cookie ? { cookie } : {} });
    if (!useRecord) return resolve(req);
    const { result, setCookies } = await renewOnce(req, store, resolve, (r) => r.setCookies, () => clock);
    return { session: result.session, setCookies };
  };
  // A browser's jar: what a request carries, and what an answer sets (later Set-Cookies win).
  const jar = (start: Record<string, string>) => {
    const j = new Map(Object.entries(start));
    return {
      header: () => [...j].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`).join("; "),
      take: (setCookies: string[]) => {
        for (const c of setCookies) {
          const [pair] = c.split(";");
          const i = pair!.indexOf("=");
          j.set(pair!.slice(0, i), pair!.slice(i + 1));
        }
      },
      get: (k: string) => j.get(k),
    };
  };
  return { worker, jar, log, live, get wiped() { return wiped; }, tick: (ms: number) => void (clock += ms), store, rows };
}

describe("sign-in renewal in the dashboard Worker (LIFE-3042)", () => {
  test("the Nov 24 case: an answer whose cookies never reached the browser, and the spent token 95 s later, keeps every sign-in", async () => {
    // Without the record: accounts sees the spent token past its grace and ends every sign-in.
    const before = world();
    const lost = before.jar({ [RT]: "rt-0" }).header();
    expect((await before.worker(lost, false)).session).not.toBeNull();
    before.tick(95_000);
    expect((await before.worker(lost, false)).session).toBeNull();
    expect(before.wiped).toBe(true);

    // With it: the request goes on with the token the lost answer carried, and the browser gets it.
    const w = world();
    const browser = w.jar({ [RT]: "rt-0" });
    const first = await w.worker(browser.header());
    expect(first.session).not.toBeNull();
    // ...the answer is lost: the browser keeps rt-0.
    w.tick(95_000);
    const again = await w.worker(browser.header());
    browser.take(again.setCookies);
    expect(again.session).not.toBeNull();
    expect(w.wiped).toBe(false);
    expect(w.log).toEqual(["rt-0", "rt-1"]);
    expect(browser.get(RT)).toBe("rt-2");
    // And it stays signed in from there.
    w.tick(11 * 60_000);
    const later = await w.worker(browser.header());
    browser.take(later.setCookies);
    expect(later.session).not.toBeNull();
    expect(w.wiped).toBe(false);
  });

  test("a tab that slept past a renewal sends its old cookies: nothing is spent and the browser's newer cookies stay", async () => {
    const w = world();
    const browser = w.jar({ [RT]: "rt-0" });
    const held = browser.header(); // a request that took its cookies, then the tab slept
    const renewed = await w.worker(browser.header());
    browser.take(renewed.setCookies);
    w.tick(11 * 60_000);
    const again = await w.worker(browser.header()); // the access token expired: rt-1 -> rt-2
    browser.take(again.setCookies);
    expect(browser.get(RT)).toBe("rt-2");
    w.tick(3 * 60 * 60_000);
    const stale = await w.worker(held);
    browser.take(stale.setCookies);
    expect(stale.setCookies).toEqual([]);
    expect(w.log).toEqual(["rt-0", "rt-1"]);
    expect(w.wiped).toBe(false);
    expect(browser.get(RT)).toBe("rt-2");
    // The browser's own next request renews as usual.
    const next = await w.worker(browser.header());
    expect(next.session).not.toBeNull();
    expect(w.wiped).toBe(false);
  });

  test("two tabs renewing at once both stay signed in, with one token between them", async () => {
    const w = world();
    const browser = w.jar({ [RT]: "rt-0" });
    const [a, b] = await Promise.all([w.worker(browser.header()), w.worker(browser.header())]);
    browser.take(a.setCookies);
    browser.take(b.setCookies);
    expect(a.session).not.toBeNull();
    expect(b.session).not.toBeNull();
    expect(browser.get(RT)).toBe("rt-1");
    expect(w.log).toEqual(["rt-0"]); // one renewal between them
    // A third tab with the old cookies a minute and a half later: answered from the record, not from accounts.
    w.tick(90_000);
    const c = await w.worker(`${RT}=rt-0`);
    browser.take(c.setCookies);
    expect(c.session).not.toBeNull();
    expect(w.wiped).toBe(false);
  });

  test("a fresh access token renews nothing and never reads the record", async () => {
    const w = world();
    let reads = 0;
    const store: RenewalStore = { get: async () => (reads++, null), put: async () => {} };
    const req = new Request(URL_, { headers: { cookie: `${AT}=${jwt(Date.now() + 300_000)}; ${RT}=rt-0; other=1` } });
    const p = await prepare(req, store);
    expect(p.request).toBe(req);
    expect(p.spends).toBeUndefined();
    expect(reads).toBe(0);
    void w;
  });

  test("the record never holds a refresh token", async () => {
    const w = world();
    await w.worker(`${RT}=rt-0`);
    expect(w.rows.size).toBe(1);
    const all = JSON.stringify([...w.rows]);
    expect(all).not.toContain("rt-0");
    expect(all).not.toContain("rt-1");
  });
});
