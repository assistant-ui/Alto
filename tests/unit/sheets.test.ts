// The sheets the appos-cloud SDK shows by itself, read from a stub document.
import { describe, expect, it, vi } from "vitest";

type Node = { textContent: string; setAttribute(): void; append(): void; remove(): void };
const node = (): Node => ({ textContent: "", setAttribute() {}, append() {}, remove() {} });

let parts: Record<string, Node> = {};
vi.stubGlobal("location", { hash: "" });
vi.stubGlobal("document", {
  title: "Draw",
  body: { append() {} },
  createElement: () => ({
    ...node(),
    attachShadow: () => {
      parts = { h2: node(), p: node(), ".row": node() };
      return { innerHTML: "", querySelector: (s: string) => parts[s] };
    },
  }),
});

const { CloudError, explain } = await import("../../packages/appos-cloud/src/index");
const room = {} as Parameters<typeof explain>[1];

describe("Update to join", () => {
  it("names the build the room runs, not only its display version", () => {
    // Draw 0.0.1 (2) opening a room on Draw 0.0.1 (3).
    explain(new CloudError("update-required", "", 426, { version: "0.0.1", build: 3, hash: "h" }), room);
    expect(parts.h2!.textContent).toBe("Update to join");
    expect(parts.p!.textContent).toBe("This room runs Draw 0.0.1 (3). Update to join.");
  });

  it("names the version for apps without builds", () => {
    explain(new CloudError("update-required", "", 426, { version: "2.0.0", hash: "h" }));
    expect(parts.p!.textContent).toBe("This backend runs Draw 2.0.0. Update to join.");
  });

  it("does not print undefined when the error carries no version", () => {
    // What the shell sends over postMessage: a code and a message, no details.
    explain(new CloudError("update-required", "This version of Draw is out of date."));
    expect(parts.p!.textContent).toBe("This backend runs a newer Draw. Update to join.");
  });
});
