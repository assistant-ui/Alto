// appos-host/next: route matching and the in-page server for Next.js route
// handlers (docs/nextjs.md). The full build runs in tests/e2e/next.spec.ts.
import { beforeAll, describe, expect, it } from "vitest";
import { compile } from "../../packages/appos-host/src/next/routes";

let serve: typeof import("../../packages/appos-host/src/next/runtime").serve;
beforeAll(async () => {
  // appos-client reads the frame's document when it loads.
  Object.assign(globalThis, { window: { parent: {} }, document: { title: "Test", referrer: "" }, location: { hash: "", search: "", pathname: "/" } });
  ({ serve } = await import("../../packages/appos-host/src/next/runtime"));
});

describe("compile", () => {
  it("matches static, dynamic and catch-all segments", () => {
    expect(compile("/api/chat")("/api/chat")).toEqual({});
    expect(compile("/api/chat")("/api/chat/")).toEqual({});
    expect(compile("/api/chat")("/api/chats")).toBeUndefined();
    expect(compile("/items/[id]")("/items/a%20b")).toEqual({ id: "a b" });
    expect(compile("/docs/[...slug]")("/docs/a/b")).toEqual({ slug: ["a", "b"] });
    expect(compile("/docs/[...slug]")("/docs")).toBeUndefined();
    expect(compile("/x/[[...all]]")("/x")).toEqual({});
    expect(compile("/x/[[...all]]")("/x/1/2")).toEqual({ all: ["1", "2"] });
  });
});

describe("serve", () => {
  const server = () => serve([
    {
      pathname: "/items/[id]",
      mod: {
        async GET(req: Request & { nextUrl: URL }, { params }: { params: Promise<{ id: string }> }) {
          return Response.json({ id: (await params).id, q: req.nextUrl.searchParams.get("q") });
        },
        POST() {
          throw new Error("boom");
        },
      },
    },
  ]);

  it("calls the method's handler with params and a NextRequest", async () => {
    const res = await server().fetch(new Request("https://app.test/items/7?q=hi"));
    expect(await res.json()).toEqual({ id: "7", q: "hi" });
  });

  it("answers 405 with Allow, 500 on a throw, 404 off the table", async () => {
    const put = await server().fetch(new Request("https://app.test/items/7", { method: "PUT" }));
    expect([put.status, put.headers.get("allow")]).toEqual([405, "GET, POST"]);
    const post = await server().fetch(new Request("https://app.test/items/7", { method: "POST" }));
    expect(post.status).toBe(500);
    expect((await server().fetch(new Request("https://app.test/nope"))).status).toBe(404);
  });

  it("makes appOS the AI SDK's default provider", () => {
    server();
    const provider = (globalThis as { AI_SDK_DEFAULT_PROVIDER?: { languageModel(id: string): { provider: string; modelId: string } } })
      .AI_SDK_DEFAULT_PROVIDER!;
    expect(provider.languageModel("openai/gpt-5")).toMatchObject({ provider: "appos", modelId: "openai/gpt-5" });
    expect(provider.languageModel("anthropic/claude-haiku-5-5").modelId).toBe("claude-haiku-5-5");
  });
});
