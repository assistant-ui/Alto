// Error reports (src/lib/error-reports.ts): a page's report as the shell files it, the wire as the cloud reads it, the
// shell's dedupe and batching, the host client's POST, and the sandbox script sending them.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIRST_MS, MAX_REPORTS, MAX_REPORTS_BYTES, REPEAT_MS, SHELL_APP, cleanReport, errorFiler, errorMessage, isReportApp, readErrorReports, urlAppReportId, type ErrorDest, type ErrorReport } from "../../src/lib/error-reports";
import { APP_HEADER, LiveWorkerHostClient, newDpopKey } from "../../src/lib/live-workers/host-client";
import { agentScript } from "../../sandbox/src/inject";
import { fileAppErrorReport, fileErrorReport, watchShellErrors } from "../../src/lib/error-filing";
import { SIGNED_IN_ANSWER_MS } from "../../src/lib/cloud";
import { CLOUD } from "../../src/lib/live-workers/model";
import { labelForUrl } from "../../src/lib/swbn/identity";
import { registerLiveWorkerHost, type LiveWorkerHost } from "../../src/lib/live-workers/hosts";
import { getLogs, logFromMessage, pushLog } from "../../src/lib/logs";
import { KEEPALIVE_BYTES, withKeepalive } from "../../src/lib/keepalive";

describe("cleanReport", () => {
  it("keeps the code, the message's first line and the route's path, clipped", () => {
    expect(cleanReport({ code: "Connect Failed/403", message: "TypeError: x\n  at y", route: "/runs/1?token=s#k", extra: "dropped" })).toEqual({
      code: "connect-failed/403",
      message: "TypeError: x",
      route: "/runs/1",
    });
    expect(cleanReport({ code: "x".repeat(99), message: "m".repeat(999) })).toEqual({ code: "x".repeat(60), message: "m".repeat(300) });
    expect(cleanReport({ code: "shown", route: "https://evil.example/x" })).toEqual({ code: "shown", message: "" });
  });

  it("refuses anything but a plain object with a string code", () => {
    for (const r of [undefined, "x", [{ code: "x" }], { kind: "x" }, { code: "" }]) expect(cleanReport(r)).toBeUndefined();
  });
});

describe("errorMessage", () => {
  it("is the error's name and message, first line only", () => {
    expect(errorMessage(new RangeError("bad\nmore"))).toBe("RangeError: bad");
    expect(errorMessage("plain")).toBe("plain");
  });
});

describe("readErrorReports", () => {
  const ok = { code: "uncaught", message: "TypeError: x", route: "/a", count: 2 };
  it("keeps the well-formed reports", () => {
    expect(readErrorReports({ reports: [ok, { code: "rejection", message: "", count: 1 }] })).toEqual([ok, { code: "rejection", message: "", count: 1 }]);
  });

  it("drops a report with a bad field", () => {
    const bad = [
      { ...ok, code: "Upper" },
      { ...ok, code: "x".repeat(61) },
      { ...ok, message: "m".repeat(301) },
      { ...ok, message: 1 },
      { ...ok, route: "/a?q=1" },
      { ...ok, route: "a" },
      { ...ok, route: `/${"r".repeat(200)}` },
      { ...ok, count: 0 },
      { ...ok, count: 1.5 },
      null,
      "x",
    ];
    expect(readErrorReports({ reports: [...bad, ok] })).toEqual([ok]);
  });

  it("refuses a body without a reports array, or with more than 20", () => {
    expect(readErrorReports(null)).toBeUndefined();
    expect(readErrorReports({ reports: ok })).toBeUndefined();
    expect(readErrorReports({ reports: Array(MAX_REPORTS + 1).fill(ok) })).toBeUndefined();
    expect(readErrorReports({ reports: Array(MAX_REPORTS).fill(ok) })).toHaveLength(MAX_REPORTS);
  });
});

describe("errorFiler", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const setup = () => {
    const sent: [ErrorDest, ErrorReport[]][] = [];
    const { file, flushNow, batches } = errorFiler(async (dest, reports) => void sent.push([dest, reports]));
    return { sent, file, flushNow, batches };
  };
  const board = { host: "home.example.com", app: "did:web:board" };
  const shell = { host: "cloud", app: "appos-shell" };

  it("sends the first of each within 5 s, batched by where it goes", () => {
    const { sent, file } = setup();
    file(board, { code: "uncaught", message: "a", route: "/x" });
    file(board, { code: "uncaught", message: "a" });
    file(board, { code: "rejection", message: "b" });
    file(shell, { code: "uncaught", message: "a" });
    vi.advanceTimersByTime(FIRST_MS - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual([
      [board, [{ code: "uncaught", message: "a", route: "/x", count: 2 }, { code: "rejection", message: "b", count: 1 }]],
      [shell, [{ code: "uncaught", message: "a", count: 1 }]],
    ]);
  });

  it("sends repeats only as a count, at most once a minute", () => {
    const { sent, file } = setup();
    file(board, { code: "uncaught", message: "a" });
    vi.advanceTimersByTime(FIRST_MS);
    expect(sent).toHaveLength(1);
    for (let i = 0; i < 3; i++) file(board, { code: "uncaught", message: "a" });
    vi.advanceTimersByTime(REPEAT_MS - 1);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sent[1]).toEqual([board, [{ code: "uncaught", message: "a", count: 3 }]]);
    // Nothing new: nothing sent.
    vi.advanceTimersByTime(REPEAT_MS * 3);
    expect(sent).toHaveLength(2);
    // A repeat after a quiet minute goes after the usual wait.
    file(board, { code: "uncaught", message: "a" });
    vi.advanceTimersByTime(FIRST_MS);
    expect(sent[2]).toEqual([board, [{ code: "uncaught", message: "a", count: 1 }]]);
  });

  it("sends at most 20 a request", () => {
    const { sent, file } = setup();
    for (let i = 0; i < 25; i++) file(board, { code: "uncaught", message: `m${i}` });
    vi.advanceTimersByTime(FIRST_MS);
    expect(sent.map(([, r]) => r.length)).toEqual([20, 5]);
  });

  it("sends all it holds at once for a page that hides, repeats too, and never the same twice", () => {
    const { sent, file, flushNow } = setup();
    file(board, { code: "uncaught", message: "a" });
    vi.advanceTimersByTime(FIRST_MS);
    file(board, { code: "uncaught", message: "a" });
    file(board, { code: "rejection", message: "b" });
    file(shell, { code: "uncaught", message: "c" });
    flushNow();
    expect(sent.slice(1)).toEqual([
      [board, [{ code: "uncaught", message: "a", count: 1 }, { code: "rejection", message: "b", count: 1 }]],
      [shell, [{ code: "uncaught", message: "c", count: 1 }]],
    ]);
    // The page hides, then closes: nothing is held, so nothing goes again, then or when the timers would have run.
    flushNow();
    vi.advanceTimersByTime(REPEAT_MS * 2);
    expect(sent).toHaveLength(3);
  });

  it("splits a batch whose body would pass 32 KB, its bytes counted as sent: control characters and non-ASCII too", () => {
    const { sent, file, batches } = setup();
    const bodyBytes = ([dest, reports]: [ErrorDest, ErrorReport[]]) => new TextEncoder().encode(JSON.stringify({ app: dest.app, reports })).length;
    // A control character goes as \u0001, 6 bytes; "€" is 3 bytes, "😀" 4. Each report is about 1.8 KB, 20 about 36 KB.
    for (let i = 0; i < 20; i++) file(board, { code: "uncaught", message: `${i}-`.padEnd(300, "\u0001"), route: `/${"€".repeat(199)}` });
    for (let i = 0; i < 20; i++) file(shell, { code: "uncaught", message: `${i}-${"😀".repeat(149)}`, route: `/${"\u0002".repeat(199)}` });
    expect(batches(board.host)).toBe(2);
    vi.advanceTimersByTime(FIRST_MS);
    expect(sent.map(([d]) => d)).toEqual([board, board, shell, shell]);
    for (const req of sent) {
      expect(bodyBytes(req)).toBeLessThanOrEqual(MAX_REPORTS_BYTES);
      expect(readErrorReports({ reports: req[1] })).toEqual(req[1]);
    }
    expect(sent.flatMap(([, r]) => r)).toHaveLength(40);
  });

  it("counts the requests flushNow would send to a host now: one per app, and one per 20 reports", () => {
    const { file, flushNow, batches } = setup();
    const blueprints = { host: board.host, app: "did:web:blueprints" };
    expect(batches(board.host)).toBe(0);
    file(board, { code: "uncaught", message: "a" });
    file(shell, { code: "uncaught", message: "a" });
    expect(batches(board.host)).toBe(1);
    file(blueprints, { code: "uncaught", message: "a" });
    expect(batches(board.host)).toBe(2);
    for (let i = 0; i < 20; i++) file(board, { code: "uncaught", message: `m${i}` });
    expect(batches(board.host)).toBe(3);
    expect(batches("cloud")).toBe(1);
    flushNow();
    expect(batches(board.host)).toBe(0);
    // A repeat in its wait still goes in a closing page's flush.
    file(board, { code: "uncaught", message: "a" });
    expect(batches(board.host)).toBe(1);
  });

  it("drops a batch that fails, and files nothing it can't read", async () => {
    const { file } = errorFiler(() => Promise.reject(new Error("offline")));
    file(board, { code: "uncaught", message: "a" });
    file(board, "not a report");
    vi.advanceTimersByTime(FIRST_MS);
    await vi.runAllTimersAsync();
  });
});

describe("the host client's error reports", () => {
  it("POST /error-reports with the app and the host's credentials, as a keepalive request; a refusal throws", async () => {
    const seen: { url: string; method?: string; app: string | null; auth: boolean; keepalive?: boolean; body: unknown }[] = [];
    let status = 202;
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const h = new Headers(init.headers);
      seen.push({ url: String(input), method: init.method, app: h.get(APP_HEADER), auth: !!h.get("authorization") && !!h.get("dpop"), keepalive: init.keepalive, body: JSON.parse(String(init.body)) });
      return status === 202 ? Response.json({ kept: 1 }, { status }) : Response.json({ error: "not-found" }, { status });
    }) as typeof globalThis.fetch;
    const client = new LiveWorkerHostClient({ url: "https://home.example.com", token: "t".repeat(43), key: await newDpopKey() }, { fetch });
    const reports = [{ code: "uncaught", message: "TypeError: x", count: 1 }];
    await client.errorReports({ did: "did:web:board" }, reports);
    expect(seen).toEqual([{ url: "https://home.example.com/appos-host/v1/error-reports", method: "POST", app: "did:web:board", auth: true, keepalive: true, body: { reports } }]);
    status = 404;
    await expect(client.errorReports({ did: "did:web:board" }, reports)).rejects.toThrow();
  });

  it("with its proof signed ahead, calls fetch before anything is awaited, and uses each proof once", async () => {
    const proofs: string[] = [];
    const fetch = (async (_: RequestInfo | URL, init: RequestInit = {}) => {
      proofs.push(new Headers(init.headers).get("dpop")!);
      return Response.json({ kept: 1 }, { status: 202 });
    }) as typeof globalThis.fetch;
    const client = new LiveWorkerHostClient({ url: "https://home.example.com", token: "t".repeat(43), key: await newDpopKey() }, { fetch });
    const reports = [{ code: "uncaught", message: "x", count: 1 }];
    /** Sends once; how many fetches there were before its first await. */
    const sendNow = async () => {
      const sending = client.errorReports({ did: "did:web:board" }, reports);
      const now = proofs.length;
      await sending;
      return now;
    };
    const signed = () => new Promise((r) => setTimeout(r, 100));
    // With none signed ahead, fetch waits for the proof.
    expect(await sendNow()).toBe(0);
    // Signed ahead: fetch is called in this very tick, as a page's pagehide needs (WebKit drops one after an await).
    client.prepareErrorReports();
    await signed();
    expect(await sendNow()).toBe(2);
    // Each proof goes once (hosts refuse a jti seen before): the next is signed as the last one goes.
    await signed();
    expect(await sendNow()).toBe(3);
    expect(new Set(proofs).size).toBe(proofs.length);
  });

  it("with a proof signed ahead for each batch, calls fetch for every one before anything is awaited", async () => {
    const proofs: string[] = [];
    const fetch = (async (_: RequestInfo | URL, init: RequestInit = {}) => {
      proofs.push(new Headers(init.headers).get("dpop")!);
      return Response.json({ kept: 1 }, { status: 202 });
    }) as typeof globalThis.fetch;
    const client = new LiveWorkerHostClient({ url: "https://home.example.com", token: "t".repeat(43), key: await newDpopKey() }, { fetch });
    const reports = [{ code: "uncaught", message: "x", count: 1 }];
    client.prepareErrorReports(3);
    // Asked again before they're signed: none more.
    client.prepareErrorReports(3);
    await new Promise((r) => setTimeout(r, 100));
    const sending = [client.errorReports({ did: "did:web:board" }, reports), client.errorReports({ did: "did:web:blueprints" }, reports), client.errorReports({ did: "did:web:board" }, reports)];
    expect(proofs).toHaveLength(3);
    await Promise.all(sending);
    expect(new Set(proofs).size).toBe(3);
    // The last one used, the next is signed: a fourth goes at once too.
    await new Promise((r) => setTimeout(r, 100));
    const fourth = client.errorReports({ did: "did:web:board" }, reports);
    expect(proofs).toHaveLength(4);
    await fourth;
  });
});

describe("keepalive's budget", () => {
  it("sends keepalive while the page's keepalive bodies in flight stay within 64 KiB, plain past it, and keepalive again once one is done", async () => {
    const body = "x".repeat(12 * 1024);
    const answers: (() => void)[] = [];
    const sends: boolean[] = [];
    const send = (keepalive: boolean) => {
      sends.push(keepalive);
      return new Promise<void>((resolve) => answers.push(resolve));
    };
    const sent = Array.from({ length: 6 }, () => withKeepalive(body, send));
    expect(Math.floor(KEEPALIVE_BYTES / body.length)).toBe(5);
    expect(sends).toEqual([true, true, true, true, true, false]);
    answers[0]();
    await sent[0];
    sent.push(withKeepalive(body, send));
    expect(sends[6]).toBe(true);
    for (const a of answers) a();
    await Promise.all(sent);
    // A send that fails gives its bytes back too.
    await expect(withKeepalive("x".repeat(KEEPALIVE_BYTES), () => Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    expect(await withKeepalive("x".repeat(KEEPALIVE_BYTES - 12 * 1024), async (k) => k)).toBe(true);
  });

  it("counts a body's bytes, not its characters", async () => {
    const send = async (keepalive: boolean) => keepalive;
    expect(await withKeepalive("é".repeat(KEEPALIVE_BYTES / 2), send)).toBe(true);
    expect(await withKeepalive("é".repeat(KEEPALIVE_BYTES / 2 + 1), send)).toBe(false);
  });
});

describe("an app page's report in the shell", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("goes to the file's host once, and the error shows once in the app's log with no console.warn", async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, "warn");
    const filed: unknown[] = [];
    const host = { id: "home.example.com", errorReports: async (app: unknown, reports: unknown) => void filed.push([app, reports]) } as unknown as LiveWorkerHost;
    const off = registerLiveWorkerHost(host);
    const app = { id: "board-1", bundleId: "did:web:board", key: "k" };
    // What the sandbox script sends for one uncaught error: its appos:log line, then its report.
    pushLog(app.id, logFromMessage({ level: "error", text: "TypeError: x\n  at y" })!);
    fileAppErrorReport(app, "home.example.com-Board-k1", { code: "uncaught", message: "TypeError: x", route: "/" });
    await vi.advanceTimersByTimeAsync(FIRST_MS);
    off();
    expect(getLogs(app.id).map((e) => e.text)).toEqual(["TypeError: x\n  at y"]);
    expect(warn).not.toHaveBeenCalled();
    expect(filed).toEqual([[{ did: "did:web:board" }, [{ code: "uncaught", message: "TypeError: x", route: "/", count: 1 }]]]);
  });

  it("asks the file's host to ready one send for each batch held for it", async () => {
    vi.useFakeTimers();
    const prepareErrorReports = vi.fn();
    const off = registerLiveWorkerHost({ id: "home.example.com", errorReports: async () => {}, prepareErrorReports } as unknown as LiveWorkerHost);
    fileAppErrorReport({ bundleId: "did:web:board", key: "k" }, "home.example.com-Board-k1", { code: "uncaught", message: "a" });
    fileAppErrorReport({ bundleId: "did:web:board", key: "k" }, "home.example.com-Board-k1", { code: "uncaught", message: "b" });
    fileAppErrorReport({ bundleId: "did:web:blueprints", key: "k" }, "home.example.com-Blueprints-k1", { code: "uncaught", message: "a" });
    expect(prepareErrorReports.mock.calls).toEqual([[1], [1], [2]]);
    await vi.advanceTimersByTimeAsync(FIRST_MS);
    off();
  });

  it("goes to the file's host under its DID for an app its host serves (read by range)", async () => {
    vi.useFakeTimers();
    const errorReports = vi.fn(async () => {});
    const off = registerLiveWorkerHost({ id: "home.example.com", errorReports } as unknown as LiveWorkerHost);
    const app = { bundleId: "did:web:bakeoff.example", key: "k", bundleUrl: "https://store.example/bakeoff.swbn" };
    fileAppErrorReport(app, "home.example.com-Bakeoff-k1", { code: "uncaught", message: "y" });
    await vi.advanceTimersByTimeAsync(FIRST_MS);
    off();
    expect(errorReports).toHaveBeenCalledWith({ did: "did:web:bakeoff.example" }, [{ code: "uncaught", message: "y", count: 1 }]);
  });

  it("goes to the cloud for an app from a URL, named by its origin and its URL's hash", async () => {
    vi.useFakeTimers();
    const posted: unknown[] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      if (url === "/api/auth/session") return Response.json({ user: { id: "u", email: null, name: null, image: null } });
      posted.push([url, JSON.parse(String(init.body)), init.keepalive]);
      return Response.json({ kept: 1 }, { status: 202 });
    });
    const base = "https://app.example/tools/notes/";
    const key = await labelForUrl(base);
    fileAppErrorReport({ bundleId: base, key, remote: { url: base, start: "/" } }, undefined, { code: "uncaught", message: "y" });
    await vi.advanceTimersByTimeAsync(FIRST_MS);
    vi.unstubAllGlobals();
    expect(posted).toEqual([["/api/cloud/error-reports", { app: `https://app.example#${key}`, reports: [{ code: "uncaught", message: "y", count: 1 }] }, true]]);
    expect(isReportApp(`https://app.example#${key}`)).toBe(true);
  });
});

describe("the shell's report to the cloud", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("with a fetch that never answers, makes at most 2 requests: signedInFetch's one resend, and none after", async () => {
    vi.useFakeTimers();
    const posts: (boolean | undefined)[] = [];
    vi.stubGlobal("fetch", (url: string, init: RequestInit = {}) => {
      if (url === "/api/auth/session") return Promise.resolve(Response.json({ user: { id: "u", email: null, name: null, image: null } }));
      posts.push(init.keepalive);
      return new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)));
    });
    fileErrorReport({ host: CLOUD, app: SHELL_APP }, { code: "uncaught", message: "never answered" });
    await vi.advanceTimersByTimeAsync(FIRST_MS + 4 * SIGNED_IN_ANSWER_MS);
    expect(posts).toEqual([true, true]);
  });
});

describe("what a report names its app by", () => {
  it("an app from a URL: its origin and its origin label, never the URL's path", async () => {
    const key = await labelForUrl("https://app.example/tools/notes/");
    expect(urlAppReportId("https://app.example/tools/notes/", key)).toBe(`https://app.example#${key}`);
    expect(urlAppReportId("http://localhost:4173/", key)).toBe(`http://localhost:4173#${key}`);
  });

  it("the cloud takes a DID, an app from a URL's id, or the shell, and nothing else", async () => {
    const key = await labelForUrl("https://app.example/");
    for (const ok of ["did:web:board.example", "appos-shell", `https://app.example#${key}`, `http://localhost:4173#${key}`]) expect(isReportApp(ok)).toBe(true);
    for (const bad of [undefined, 1, "not a did", "https://app.example/", "https://app.example/tools/#" + key, `https://app.example#${key}x`, `https://app.example#${key.toUpperCase()}`]) {
      expect(isReportApp(bad)).toBe(false);
    }
  });
});

describe("the shell's page hiding or closing", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("sends the reports it still holds at once, and not again when the wait ends", async () => {
    vi.useFakeTimers();
    const win = new EventTarget();
    const doc = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", doc);
    vi.stubGlobal("location", { pathname: "/" });
    watchShellErrors();
    const errorReports = vi.fn(async () => {});
    const off = registerLiveWorkerHost({ id: "home.example.com", errorReports } as unknown as LiveWorkerHost);
    const app = { bundleId: "did:web:board", key: "k" };
    fileAppErrorReport(app, "home.example.com-Board-k1", { code: "uncaught", message: "hidden" });
    doc.visibilityState = "hidden";
    doc.dispatchEvent(new Event("visibilitychange"));
    expect(errorReports).toHaveBeenCalledTimes(1);
    expect(errorReports).toHaveBeenLastCalledWith({ did: "did:web:board" }, [{ code: "uncaught", message: "hidden", count: 1 }]);
    // Closed within the wait, with nothing hidden first: pagehide sends it.
    fileAppErrorReport(app, "home.example.com-Board-k1", { code: "uncaught", message: "closed" });
    win.dispatchEvent(new Event("pagehide"));
    expect(errorReports).toHaveBeenCalledTimes(2);
    expect(errorReports).toHaveBeenLastCalledWith({ did: "did:web:board" }, [{ code: "uncaught", message: "closed", count: 1 }]);
    await vi.advanceTimersByTimeAsync(REPEAT_MS * 2);
    off();
    expect(errorReports).toHaveBeenCalledTimes(2);
  });
});

describe("the sandbox script", () => {
  it("sends appos:error-report for uncaught errors, rejections and resources", () => {
    const s = agentScript(["http://localhost:10031"]);
    for (const part of ["appos:error-report", '"uncaught"', '"rejection"', '"resource"']) expect(s).toContain(part);
  });
});
