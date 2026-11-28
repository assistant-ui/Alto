// cloud/invocation-log.ts: the Tail's `app-invocation` line, so a CPU problem in production is one query by app and route.
import { describe, expect, it } from "vitest";
import { invocationLine } from "../../cloud/invocation-log";

const LIMIT = 5000;
const fetchEvent = { request: { url: "https://cloud.example/v1/actor/lw_1/api/last?token=secret", method: "GET" } };

describe("app-invocation", () => {
  it("logs an invocation that hit a limit or threw, with its route and no query", () => {
    expect(invocationLine({ outcome: "exceededCpu", cpuTime: 5003, wallTime: 5210, event: fetchEvent }, LIMIT)).toEqual({
      outcome: "exceededCpu",
      cpuMs: 5003,
      wallMs: 5210,
      route: "/v1/actor/lw_1/api/last",
    });
    expect(invocationLine({ outcome: "exceededMemory", event: { rpcMethod: "push" } }, LIMIT)?.route).toBe("rpc push");
    expect(invocationLine({ outcome: "exception", cpuTime: 3 }, LIMIT)?.outcome).toBe("exception");
  });

  it("logs one that went fine but used half the CPU limit or more", () => {
    expect(invocationLine({ outcome: "ok", cpuTime: 2500, wallTime: 2600, event: fetchEvent }, LIMIT)?.cpuMs).toBe(2500);
  });

  it("leaves out the rest: fine and well inside the limit, a client that hung up, wrangler dev's cpuTime 0", () => {
    expect(invocationLine({ outcome: "ok", cpuTime: 2499, event: fetchEvent }, LIMIT)).toBeUndefined();
    expect(invocationLine({ outcome: "canceled", cpuTime: 12 }, LIMIT)).toBeUndefined();
    expect(invocationLine({ outcome: "responseStreamDisconnected", cpuTime: 0 }, LIMIT)).toBeUndefined();
    expect(invocationLine({}, LIMIT)).toBeUndefined();
  });

  it("names no route for a URL it can't read", () => {
    expect(invocationLine({ outcome: "exception", event: { request: { url: "not a url" } } }, LIMIT)?.route).toBeUndefined();
  });
});
