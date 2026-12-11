// PR Summaries' GitHub (apps/prsummary/src/github.ts): pr-summary's own fetchPr, given appOS's placeholder token,
// reads the PR through appos.github.fetch, so no token is in the app; a pasted token still goes straight to GitHub.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const calls: { path: string; init: Record<string, unknown> }[] = [];
vi.mock("@assistant-ui/appos", () => ({
  CloudError: class extends Error {
    constructor(
      readonly code: string,
      message: string,
    ) {
      super(message);
    }
  },
  appos: {
    github: {
      fetch: async (path: string, init: Record<string, unknown>) => {
        calls.push({ path, init });
        if (path.startsWith("/graphql")) return Response.json({ data: { repository: { pullRequest: { closingIssuesReferences: { nodes: [] }, reviewThreads: { nodes: [] } } } } });
        if (/\/pulls\/7$/.test(path)) {
          return Response.json({ title: "T", body: "B", user: { login: "u" }, state: "open", merged_at: null, html_url: "https://github.com/o/r/pull/7", labels: [], base: { ref: "main" }, head: { ref: "x", sha: "a".repeat(40) }, additions: 1, deletions: 0, changed_files: 1 });
        }
        if (/\/pulls\/7\/files/.test(path)) return Response.json([{ filename: "a.ts", status: "modified", additions: 1, deletions: 0, patch: "+x" }]);
        if (/\/contents\//.test(path)) return new Response("export const x = 1;\n");
        return Response.json([]);
      },
    },
  },
}));

const direct: string[] = [];
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    direct.push(new Request(input).url);
    return new Response("[]");
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});

describe("PR Summaries through appOS's GitHub", () => {
  it("reads the pull request with appos.github.fetch, with no token of its own", async () => {
    const { APPOS_TOKEN, routeGithubThroughAppos } = await import("../../apps/prsummary/src/github");
    const { fetchPr } = await import("../../apps/prsummary/vendor/src/github");
    routeGithubThroughAppos();
    const { files, meta } = await fetchPr({ owner: "o", repo: "r", pr: 7 }, APPOS_TOKEN);
    expect(meta.title).toBe("T");
    expect(files["/pr/after/a.ts"]).toBe("export const x = 1;\n");
    expect(calls.map((c) => c.path)).toContain("/repos/o/r/pulls/7");
    expect(calls.some((c) => c.path === "/graphql" && c.init.method === "POST")).toBe(true);
    // Nothing went to GitHub directly, and no call carried an authorization of the app's.
    expect(direct).toEqual([]);
    for (const c of calls) expect(JSON.stringify(c.init.headers)).not.toContain("authorization");
  });

  it("sends a pasted token's requests straight to GitHub, as before", async () => {
    const { headSha } = await import("../../apps/prsummary/vendor/src/github");
    await headSha({ owner: "o", repo: "r", pr: 7 }, "github_pat_x").catch(() => {});
    expect(direct).toContain("https://api.github.com/repos/o/r/pulls/7");
  });
});
