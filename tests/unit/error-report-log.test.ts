// An app page's appos:error-report as an entry in the app's log (src/lib/logs.ts errorReportLog): the report as JSON
// on an error line; anything that isn't a report with a code is dropped.
import { describe, expect, it } from "vitest";
import { errorReportLog } from "../../src/lib/logs";

describe("errorReportLog", () => {
  it("is an error line with the report as it came", () => {
    const report = { kind: "shown", code: "couldnt-move/network", where: "/board?item", view: "board", online: true, count: 1 };
    const entry = errorReportLog(report);
    expect(entry?.level).toBe("error");
    expect(entry?.text).toBe(`error report ${JSON.stringify(report)}`);
  });

  it("drops what isn't a report", () => {
    expect(errorReportLog(undefined)).toBeUndefined();
    expect(errorReportLog("x")).toBeUndefined();
    expect(errorReportLog([{ code: "x" }])).toBeUndefined();
    expect(errorReportLog({ kind: "shown" })).toBeUndefined();
  });

  it("keeps an entry to 4000 characters", () => {
    expect(errorReportLog({ code: "x", stack: "a".repeat(5000) })?.text.length).toBe(4000);
  });
});
