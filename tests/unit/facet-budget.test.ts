// cloud/facet-budget.ts: when the supervisor restarts a LiveWorker's facet so a stream it holds never runs it into the
// subrequest cap (Board in the cloud failed every call, 50 calls after a page opened its stream).
import { describe, expect, it } from "vitest";
import { FACET_BUDGET, FacetBudget, isSubrequestLimit } from "../../cloud/facet-budget";

const CAP_ERROR =
  "Too many subrequests by single Worker invocation. To configure this limit, refer to https://developers.cloudflare.com/workers/wrangler/configuration/#limits";

describe("facet budget", () => {
  it("restarts once the calls reach the line, only while nothing runs in the facet", () => {
    const b = new FacetBudget(3);
    b.charge();
    b.charge();
    expect(b.restartDue(0)).toBe(false);
    b.charge();
    expect(b.restartDue(1)).toBe(false);
    expect(b.restartDue(0)).toBe(true);
    b.reset();
    expect(b.calls).toBe(0);
    expect(b.restartDue(0)).toBe(false);
  });

  it("restarts at once after a call failed on the cap, even with calls running", () => {
    const b = new FacetBudget(1000);
    expect(b.failed(new Error("not this time"), b.facet)).toBe(false);
    expect(b.restartDue(2)).toBe(false);
    expect(b.failed(new Error(CAP_ERROR), b.facet)).toBe(true);
    expect(b.restartDue(2)).toBe(true);
    b.reset();
    expect(b.restartDue(2)).toBe(false);
  });

  it("a call that started on a facet since restarted doesn't restart the new one", () => {
    const b = new FacetBudget(1000);
    const old = b.facet;
    b.reset();
    expect(b.failed(new Error(CAP_ERROR), old)).toBe(false);
    expect(b.restartDue(0)).toBe(false);
  });

  it("knows the runtime's error, as an Error or its stack text", () => {
    expect(isSubrequestLimit(new Error(CAP_ERROR))).toBe(true);
    expect(isSubrequestLimit(`Error: ${CAP_ERROR}\n    at async AppRunner.fetch (worker.js:37487:17)`)).toBe(true);
    expect(isSubrequestLimit(new Error("Network connection lost."))).toBe(false);
  });

  it("restarts well before the cap the facet is loaded with", () => {
    expect(FACET_BUDGET.restartAt).toBeLessThan(FACET_BUDGET.subRequests);
    expect(new FacetBudget().restartDue(0)).toBe(false);
  });
});
