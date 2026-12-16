// The model's tool loop appos.LanguageModel and the shell's dev assistant share (src/tool-loop.ts), on a scripted model.
// Run: node --test packages/appos-client/test/tool-loop.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { NOT_RUN, runToolLoop, type LoopMessage, type LoopOptions, type LoopPart } from "../src/tool-loop.ts";

const finish = (unified: string, raw?: string): LoopPart => ({ type: "finish", finishReason: { unified, ...(raw && { raw }) } });
const call = (id: string, toolName: string, input: unknown): LoopPart => ({ type: "tool-call", toolCallId: id, toolName, input: JSON.stringify(input) });

/** A model that answers each call with the next of `steps`. */
function scripted(steps: LoopPart[][]): LoopOptions["call"] {
  let n = 0;
  return async function* () {
    yield* steps[n++] ?? [];
  };
}

const errors: Pick<LoopOptions, "failed" | "tooMany"> = {
  failed: (code, message) => Object.assign(new Error(message), { code }),
  tooMany: () => new Error("too many"),
};

test("Stop pressed during a step's first tool: its later writes and deletes don't run, and each call still has a result", async () => {
  const stop = new AbortController();
  const files = new Map([["/b.html", "b"]]);
  const ran: string[] = [];
  const messages: LoopMessage[] = [{ role: "user", content: "make it" }];
  const done = runToolLoop({
    ...errors,
    call: scripted([[call("1", "write_file", { path: "/a.html" }), call("2", "delete_file", { path: "/b.html" }), call("3", "write_file", { path: "/c.html" }), finish("tool-calls")], [{ type: "text-delta", delta: "Done." }, finish("stop")]]),
    options: {},
    messages,
    signal: stop.signal,
    tools: [
      {
        name: "write_file",
        inputSchema: {},
        execute: async ({ path }: { path: string }) => {
          ran.push(`write ${path}`);
          files.set(path, "x");
          // The person presses Stop while the first write is under way.
          if (path === "/a.html") stop.abort(new DOMException("Stopped.", "AbortError"));
          return { ok: true };
        },
      },
      { name: "delete_file", inputSchema: {}, execute: async ({ path }: { path: string }) => (ran.push(`delete ${path}`), files.delete(path), { ok: true }) },
    ],
  });
  await assert.rejects(done, { name: "AbortError" });
  assert.deepEqual(ran, ["write /a.html"]);
  assert.deepEqual([...files.keys()].sort(), ["/a.html", "/b.html"]);
  const results = (messages.at(-1)!.content as { toolCallId: string; output: { type: string; value: unknown } }[]).map((r) => [r.toolCallId, r.output.type, r.output.value]);
  assert.deepEqual(results, [["1", "json", { ok: true }], ["2", "error-text", NOT_RUN], ["3", "error-text", NOT_RUN]]);
});

test("a refused answer, or one cut off before its finish, fails with its code instead of ending as if complete", async () => {
  for (const [steps, code] of [
    [[{ type: "text-delta", delta: "I can't" }, finish("content-filter", "refusal")], "refused"],
    [[{ type: "text-delta", delta: "Half an ans" }], "interrupted"],
  ] as const) {
    const done = runToolLoop({ ...errors, call: scripted([[...steps]]), options: {}, messages: [], tools: [], signal: new AbortController().signal });
    await assert.rejects(done, { code });
  }
});

test("the model's answer after its tools ends the loop, with each step on the conversation", async () => {
  const messages: LoopMessage[] = [];
  await runToolLoop({
    ...errors,
    call: scripted([[call("1", "read_file", { path: "/a" }), finish("tool-calls")], [{ type: "text-delta", delta: "It says hi." }, finish("stop")]]),
    options: {},
    messages,
    tools: [{ name: "read_file", inputSchema: {}, execute: () => "hi" }],
    signal: new AbortController().signal,
  });
  assert.deepEqual(messages.map((m) => m.role), ["assistant", "tool", "assistant"]);
});
