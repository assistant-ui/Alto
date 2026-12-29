// Made-up computers with a made-up Claude Code that answers as a real one would (agents.ts): what Chat is built against
// until Alto's shell gives it the real ones. Loaded only by a page that asks for it (?agents=made-up). It behaves as the
// real path is meant to: an answer grows a line at a time, a message the person sends stands at once under the id Chat
// gave it and stays under it, and Stop cuts the turn that runs.
import type { Message, MessageCall as CallPart } from "trajectory-next/convert";
import { messageTree, TREE_VERSION } from "trajectory-next/tree";
import type { Agent, AgentError, Answer, Message as Tree, Sent, Source, Thread as Shown, ThreadHead, Watched } from "./agents";

/** A conversation as it is here, before its messages are made into what Chat gets, as a host does before it sends them. */
type Thread = Omit<Shown, "messages"> & { messages: Message[] };
const trees = new WeakMap<Message, Promise<Tree>>();
const treeOf = (m: Message) => trees.get(m) ?? (trees.set(m, messageTree(m, { maxBytes: 100_000 })), trees.get(m)!);
const shown = async (t: Thread): Promise<Shown> => {
  const messages = await Promise.all(t.messages.map(treeOf));
  if (then === "wrong") messages.splice(1, 0, { ...messages[1]!, id: "w1", children: [{ type: "call" }] } as unknown as Tree, { ...messages[1]!, id: "w2", children: undefined } as unknown as Tree);
  return { ...t, tree: TREE_VERSION, messages };
};

const said = (id: string, role: Message["role"], children: Message["children"], status: Message["status"] = "done"): Message => ({ type: "message", id, role, status, harness: "claude-code", ...(role === "assistant" && { model: "opus" }), children });
const call = (id: string, name: string, input: CallPart["input"], status: CallPart["status"] = "done", preview?: string, bytes?: number): CallPart => ({ type: "call", id, name, status, input, ...(preview !== undefined && { preview, bytes: bytes ?? preview.length }) });
const refuse = (code: AgentError) => Object.assign(new Error(code), { code });

const TESTS = "$ pnpm test login\n\n ✓ signs in with a code (212 ms)\n ✓ keeps the session after a reload (198 ms)\n ✓ signs out everywhere (87 ms)\n\n 3 passed";
const BEFORE: Message[] = [
  said("m1", "user", [{ type: "text", text: "The login test fails about one run in ten. Find out why and fix it." }]),
  said("m2", "assistant", [
    { type: "text", text: "I'll read the test and the session code first." },
    call("c1", "Read", { file_path: "src/auth/login.test.ts" }, "done", "import { test } from \"vitest\";\n…", 2140),
    call("c2", "Grep", { pattern: "Date.now", path: "src/auth" }, "done", "src/auth/session.ts:41:  const expires = Date.now() + TTL;"),
  ]),
];
/** One answer, as the lines of its words and the calls after them. */
type Turn = { lines: string[]; calls?: [name: string, input: CallPart["input"], preview?: string][]; after?: string[] };
const FIRST: Turn = {
  lines: ["The session reads the wall clock directly, so the test fails whenever it runs across a second boundary.", " I'll take the time from the clock the session is given, then run the tests."],
  calls: [["Edit", { file_path: "src/auth/session.ts", old_string: "  const expires = Date.now() + TTL;\n  return { user, expires };", new_string: "  const expires = clock.now() + TTL;\n  return { user, expires, clock };" }, "The file src/auth/session.ts has been updated."], ["Bash", { command: "pnpm test login" }, TESTS]],
  after: ["Fixed: the three login tests pass, **twenty runs in a row**.", "\n\n| Test | Before | Now |\n| - | -: | -: |\n| signs in with a code | 18 of 20 | 20 of 20 |\n\nThe session takes its time from `clock`:", "\n\n```ts\nconst expires = clock.now() + TTL;\n```"],
};
const NEXT: Turn = {
  lines: ["On it.", " I'll look at what that touches before I change anything."],
  calls: [["Grep", { pattern: "session", path: "src" }, "src/auth/session.ts\nsrc/auth/clock.ts\nsrc/app.ts"]],
  after: ["That is in three files.", " I changed nothing yet: say the word and I'll go on."],
};

const LEVELS = ["low", "medium", "high", "xhigh", "max"];
const AGENTS: Agent[] = [
  { harness: "claude-code", name: "Claude Code", signedIn: true, models: [{ id: "fable", name: "Fable 5.2", efforts: LEVELS, effort: "high" }, { id: "opus", name: "Opus 5.6", default: true, efforts: LEVELS, effort: "high" }, { id: "sonnet", name: "Sonnet 5.6", efforts: LEVELS.slice(0, 3) }, { id: "haiku", name: "Haiku 5.5", efforts: [] }] },
  { harness: "antigravity-cli", name: "Antigravity", signedIn: true, models: [{ id: "gemini-pro", name: "Gemini 4 Pro (High)", default: true, efforts: [] }], why: "own-sign-in" },
  { harness: "codex", name: "Codex", signedIn: false, why: "signed-out", models: [{ id: "gpt-6.3-astra", name: "GPT-6.3 Astra", default: true, efforts: LEVELS.slice(0, 4), effort: "medium" }] },
];
/** How the made-up world ends up, for a look at each state: &then=disconnected, no-access, account, empty, wrong (two messages of a shape Chat can't draw), or cancel (the person says no in Alto's window). */
const then = new URLSearchParams(location.search).get("then");

/** The conversation on the one computer that is online, and who hears of its changes. */
let thread: Thread | undefined = then === "empty" ? undefined : { id: "t1", title: "Fix the flaky login test", harness: "claude-code", model: "opus", effort: "high", status: "running", can: { send: true, interrupt: true, answer: false, model: false }, mode: "acts on its own", queued: [], messages: BEFORE };
type Here = { status: "live" | "offline"; data: Thread } | Extract<Watched, { status: "ended" }>;
let ended: Here | undefined;
/** Tells what is here now, its messages as trees: one that was overtaken meanwhile isn't told. */
const teller = (hear: (now: Watched) => void) => {
  let told = 0;
  return (here: Here) => {
    const mine = ++told;
    if (here.status === "ended") hear(here);
    else void shown(here.data).then((data) => mine === told && hear({ status: here.status, data }));
  };
};
const hearing = new Set<(here: Here) => void>();
const now = (): Here => ended ?? { status: "live", data: thread ?? { id: "", title: "", harness: "claude-code", status: "ended", can: { send: false, interrupt: false, answer: false, model: false }, mode: "acts on its own", queued: [], messages: [] } };
/** The ones before it on that computer, which take no more words here: one that is done, one cut short with part of an answer left on the computer, the newest first. */
const idle = (id: string, title: string, messages: Message[]): Thread => ({ id, title, harness: "claude-code", model: "sonnet", status: "idle", can: { send: false, interrupt: false, answer: false, model: false }, mode: "acts on its own", queued: [], messages });
const earlier: Thread[] = then === "empty" ? [] : [
  idle("t0", "Tighten the API types", [said("o1", "user", [{ type: "text", text: "Make the API's answers typed end to end." }]), said("o2", "assistant", [call("o2b", "Bash", { command: "mkdir -p src/api && cat > src/api/health.ts <<'EOF'\nexport function health(app: App) {\n  app.get(\"/health\", (c) => {\n\n    return c.json({ ok: true });\n  });\n}\nEOF" }), { type: "text", text: "Every route has a typed answer now, and the client reads the same types. More on [typed routes](https://example.com/routes), on [the old page](http://example.com/old), or [by mail](mailto:api@example.com)." }]), { ...said("o3", "user", [{ type: "text", text: "Build 12 passed." }]), from: { name: "Simon", channel: "ci" } }]),
  // A long one, to scroll through, with parts of it missing (inPart).
  idle("t-2", "Move the settings to one file", Array.from({ length: 100 }, (_, i) => [
    said(`l${i}u`, "user", [{ type: "text", text: `Now setting ${i + 1}, please.` }]),
    said(`l${i}a`, "assistant", [
      { type: "text", text: `Setting ${i + 1} is read in two places. I'll move it to \`src/settings.ts\` and look for what is left.` },
      call(`l${i}e`, "Edit", { file_path: "src/settings.ts", old_string: "export const settings = {", new_string: `export const settings = {\n  setting${i + 1}: read("setting-${i + 1}"),` }, "done", "The file src/settings.ts has been updated."),
      call(`l${i}b`, "Bash", { command: `grep -rn "setting-${i + 1}" src | grep -v settings.ts; pnpm test settings 2>&1 | tail -5` }, i % 9 === 4 ? "failed" : "done", " 12 passed", i % 9 === 4 ? 48_200 : undefined),
    ]),
    said(`l${i}z`, "assistant", [{ type: "text", text: `- Setting ${i + 1} is in one place now\n- The tests pass` }]),
  ]).flat()),
  idle("t-1", "Read the whole changelog", [said("p1", "user", [{ type: "text", text: "Read the changelog and say what changed this year." }]), { ...said("p2", "assistant", [{ type: "text", text: "This year's entries, the newest first:\n\n- The sign-in moved to codes.\n- The session keeps its own clock.", bytes: 48_200 }]), more: 3 }]),
];
/** Of the long one, which are still on the computer: the oldest, and some in the middle, as after a while without a line. They come 40 at a time, from their end. */
const missing = [{ from: 0, to: 90, loading: false }, { from: 150, to: 240, loading: false }];
function inPart(t: Thread, change: () => void): Thread {
  const holes = missing.filter((m) => m.from < m.to);
  return {
    ...t,
    messages: t.messages.filter((_, i) => !holes.some((m) => i >= m.from && i < m.to)),
    older: holes.map((m) => ({
      before: t.messages[m.to]!.id,
      count: m.to - m.from,
      loading: m.loading,
      load: () => {
        if (m.loading) return;
        m.loading = true;
        change();
        setTimeout(() => ((m.to = Math.max(m.from, m.to - 40)), (m.loading = false), change()), 700);
      },
    })),
  };
}
const times = new Map<string, string>();
const headOf = (t: Thread, i: number): ThreadHead => ({ id: t.id, title: t.title, harness: t.harness, status: t.status, at: times.get(t.id) ?? (times.set(t.id, new Date(Date.now() - i * 3_600_000).toISOString()), times.get(t.id)!) });
const lists = new Set<(now: Answer<{ threads: ThreadHead[] }>) => void>();
const listed = (): Answer<{ threads: ThreadHead[] }> => ({ status: "live", data: { threads: [...(thread ? [thread] : []), ...earlier].map(headOf) } });
const tell = () => (hearing.forEach((hear) => hear(now())), lists.forEach((hear) => hear(listed())));
const change = (to: Partial<Thread>) => ((thread = { ...thread!, ...to }), tell());
/** A message in its place under its id, or at the end. */
const put = (m: Message) => change({ messages: thread!.messages.some((o) => o.id === m.id) ? thread!.messages.map((o) => (o.id === m.id ? m : o)) : [...thread!.messages, m] });

let timer: ReturnType<typeof setTimeout> | undefined;
let turns = 0;
/** The agent's turn: its answer grows under one id, a line or a call's change at a time. */
function answer(turn: Turn) {
  const n = ++turns;
  const calls = (turn.calls ?? []).map(([name, input, preview], i) => ({ id: `t${n}c${i}`, name, input, preview }));
  // Each step: the first answer as it is then, and the one after its calls.
  const steps: Message[][] = [[said(`t${n}a`, "assistant", [], "streaming")]];
  const text = (lines: string[], upTo: number) => [{ type: "text" as const, text: lines.slice(0, upTo).join("") }];
  turn.lines.forEach((_, i) => steps.push([said(`t${n}a`, "assistant", text(turn.lines, i + 1), "streaming")]));
  const all = text(turn.lines, turn.lines.length);
  calls.forEach((c, i) => {
    const done = calls.slice(0, i).map((d) => call(d.id, d.name, d.input, "done", d.preview));
    steps.push([said(`t${n}a`, "assistant", [...all, ...done, call(c.id, c.name, c.input, "running")], "streaming")]);
    steps.push([said(`t${n}a`, "assistant", [...all, ...done, call(c.id, c.name, c.input, "done", c.preview)], i === calls.length - 1 ? "done" : "streaming")], [], []);
  });
  const first = said(`t${n}a`, "assistant", [...all, ...calls.map((c) => call(c.id, c.name, c.input, "done", c.preview))]);
  (turn.after ?? []).forEach((_, i) => steps.push([first, said(`t${n}b`, "assistant", text(turn.after!, i + 1), i === turn.after!.length - 1 ? "done" : "streaming")]));
  change({ status: "running", can: { ...thread!.can, interrupt: true } });
  let at = 0;
  const next = () => {
    const [a, b] = steps[at++] ?? [];
    if (a) put(a);
    if (b) put(b);
    if (at === 4 && then === "disconnected") return void ((ended = { status: "offline", data: thread! }), tell());
    if (at === 4 && (then === "no-access" || then === "account")) return void ((ended = { status: "ended", reason: "forbidden", message: then === "account" ? "Who is signed in changed." : "Only the app you chose as your assistant can read your agents." }), tell());
    if (at < steps.length) timer = setTimeout(next, 300);
    else change({ status: "idle", can: { ...thread!.can, interrupt: false } });
  };
  timer = setTimeout(next, 600);
}
if (thread) answer(FIRST);

const online = (host: string) => {
  if (host !== "made-up-1") throw refuse("offline");
  if (ended) throw refuse(ended.status === "ended" ? "no-access" : "offline");
};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** As a source that lists none and has the newest alone, with &list=no: the real one is so today. */
const hasList = new URLSearchParams(location.search).get("list") !== "no";

export const madeUp: Source = {
  hosts(tell) {
    // &mini=offline: the one that answers is away, to see what is kept of it grey.
    tell([{ id: "made-up-1", name: "Mac mini", online: new URLSearchParams(location.search).get("mini") !== "offline" }, { id: "made-up-2", name: "MacBook Air", online: false }, { id: "made-up-3", name: "Old-MacBook-Pro-in-the-attic", online: true }]);
    return () => {};
  },
  agents(host, tell) {
    // One whose program is too old refuses, in Alto's words.
    if (host === "made-up-3") return (tell({ status: "ended", reason: "needs-update", message: "Old-MacBook-Pro-in-the-attic can't be read by a chat app yet. Update Alto's program on it." }), () => {});
    if (host !== "made-up-1") return (tell({ status: "loading" }), () => {});
    // The first answer takes a moment, as the agents there are asked.
    tell({ status: "live", data: { agents: [], asking: true } });
    const answered = setTimeout(() => tell({ status: "live", data: { agents: AGENTS } }), 1200);
    return () => clearTimeout(answered);
  },
  threads(host, hear) {
    if (host !== "made-up-1") return (hear({ status: "loading" }), () => {});
    lists.add(hear);
    hear(listed());
    return () => void lists.delete(hear);
  },
  thread(host, hear, id) {
    if (host !== "made-up-1") return (hear({ status: "loading" }), () => {});
    const old = earlier.find((t) => t.id === id);
    const tell = teller(hear);
    if (old?.id === "t-2") {
      let gone = false;
      const again = () => void (gone || tell({ status: "live", data: inPart(old, again) }));
      again();
      return () => void (gone = true);
    }
    if (old) return (tell({ status: "live", data: old }), () => {});
    // Asked anew after reading ended, it can be read: as when the person put right what ended it.
    if (ended?.status === "ended" && hearing.size === 0) ended = undefined;
    hearing.add(tell);
    tell(now());
    return () => void hearing.delete(tell);
  },
  async start(host, { harness, model, effort, message }) {
    online(host);
    // Alto's own window, which asks the person first.
    await wait(700);
    if (then === "cancel") throw refuse("cancelled");
    if (!AGENTS.some((a) => a.harness === harness && a.signedIn)) throw refuse("signed-out");
    clearTimeout(timer);
    // The one that ran till now stays in the list as it is.
    if (thread) earlier.unshift({ ...thread, status: "idle", can: { ...thread.can, send: false, interrupt: false }, messages: thread.messages.map((m) => (m.status === "streaming" ? { ...m, status: "interrupted" as const } : m)) });
    thread = { id: `t${Date.now()}`, title: message.text.slice(0, 60), harness, model, effort, status: "running", can: { send: true, interrupt: true, answer: false, model: false }, mode: "acts on its own", queued: [], messages: [said(message.id, "user", [{ type: "text", text: message.text }])] };
    tell();
    answer(NEXT);
    return { thread: thread.id };
  },
  async send(host, id, message: Sent) {
    online(host);
    if (thread?.id !== id || !thread.can.send) throw refuse("ended");
    // It stands at once among what waits, as Statewire Query's client has it stand, and the computer's own takes its place there under the same id.
    change({ queued: [...thread.queued, message] });
    await wait(400);
    // The agent reads it once it is free: then it is one of the messages, in the same step.
    const read = () => {
      if (thread?.id !== id) return;
      if (thread.status === "running") return void setTimeout(read, 500);
      change({ queued: thread.queued.filter((w) => w.id !== message.id), messages: [...thread.messages, said(message.id, "user", [{ type: "text", text: message.text }])] });
      answer(NEXT);
    };
    setTimeout(read, 600);
  },
  async set(host, id, to) {
    online(host);
    if (thread?.id !== id || !thread.can.model) throw refuse("ended");
    await wait(200);
    change(to);
  },
  async interrupt(host, id) {
    online(host);
    if (thread?.id !== id) throw refuse("ended");
    if (thread.status !== "running") return;
    clearTimeout(timer);
    // Asked for, and then stopped: two steps.
    change({ interrupting: true });
    setTimeout(() => {
      if (thread?.id !== id) return;
      const cut = thread.messages.findLast((m) => m.status === "streaming");
      if (cut) put({ ...cut, status: "interrupted", children: cut.children.map((part) => (part.type === "call" && part.status === "running" ? { ...part, status: "unknown" as const } : part)) });
      const { interrupting: _, ...rest } = thread;
      thread = { ...rest, status: "idle", can: { ...thread.can, interrupt: false } };
      tell();
    }, 500);
  },
};
if (!hasList) delete madeUp.threads;
