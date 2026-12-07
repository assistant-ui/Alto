// A stand-in for `craft-anything-cli mcp --inbox <work>/inbox`: newline-delimited JSON-RPC on stdin and stdout, answering
// with what the real one answered in bakeoff-craft.json (recorded from craft-anything-cli 0.6.1). Each rebuild_status is
// the next look of the recording, and project_show and rebuild_activity_show answer as of that look; a look with a
// question waiting is held until project_inbox_answer answers it. rebuild_start asks for its approval in the inbox and
// waits for the answer file, as the real one does, then makes the project with the check pictures the recording names.
// Each answer and stop it gets is appended to <calls> as a JSON line, for the test to read.
//
//   node craft-mcp.mjs <fixture.json> <work> <calls> [stuck|blinks|gone]
//
// stuck: the build never ends (the first look, over and over). blinks: the project is missing at one look (as a read
// between Craft Anything's rename and the bind mount's catching up finds it). gone: it's missing from the first look on.
// secret:<text>: the text sits across the cuts the runner makes, in its question's detail and a program's output line.
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

const [fixturePath, work, calls, mode] = process.argv.slice(2);
const project = join(work, "project");
const inbox = join(work, "inbox");
const fixture = JSON.parse(readFileSync(fixturePath, "utf8").replaceAll("{project}", project));
const secret = mode?.startsWith("secret:") ? mode.slice("secret:".length) : undefined;
if (secret) {
  for (const look of fixture.looks) for (const q of look.show.questions) q.detail = `${"x".repeat(3_990)}${secret}`;
  fixture.activity.splice(5, 0, `10:00:00 out   ${"y".repeat(495)}${secret}`);
}
const looks = mode === "stuck" ? [fixture.looks[0]] : fixture.looks;
const answered = new Set();
let at = -1;
let stopped = false;
let blinked = 0;

// A 1x1 PNG, for each picture a check names.
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const send = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
const ok = (value) => ({ content: [{ type: "text", text: JSON.stringify({ result: value }) }], structuredContent: { result: value }, isError: false });
const refused = (message) => ({ content: [{ type: "text", text: JSON.stringify({ error: { code: "bad_input", message } }) }], isError: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const held = (i) => looks[i].show.questions.some((q) => !answered.has(q.id));

const tools = {
  async rebuild_start() {
    mkdirSync(inbox, { recursive: true });
    const id = `${Date.now()}-${process.pid}-0`;
    writeFileSync(join(inbox, `${id}.request.json`), JSON.stringify({ id, kind: "approval", title: "Allow: Start a rebuild", detail: "", choices: [], allow_text: false, action: "tool:rebuild_start", created_ms: Date.now() }));
    for (let i = 0; i < 100 && !existsSync(join(inbox, `${id}.answer.json`)); i++) await sleep(100);
    const answer = existsSync(join(inbox, `${id}.answer.json`)) ? JSON.parse(readFileSync(join(inbox, `${id}.answer.json`), "utf8")) : {};
    if (answer.allow !== true) return refused("the person declined this action");
    for (const path of fixture.looks.flatMap((l) => l.show.checks.flatMap((c) => c.artifacts))) {
      mkdirSync(dirname(join(project, path)), { recursive: true });
      writeFileSync(join(project, path), PNG);
    }
    return ok(fixture.start);
  },
  rebuild_status() {
    if (at < 0) at = 0;
    else if (!held(at) && at < looks.length - 1) at++;
    return ok(stopped ? { ...looks[at].status, status: "stopped", status_label: "Paused", running: false } : looks[at].status);
  },
  project_show: () => (at < 0 || (mode === "blinks" && at === 1 && !blinked++) || mode === "gone" ? refused(`${project} isn't a project folder`) : ok(looks[at].show)),
  rebuild_activity_show({ limit = 200 }) {
    const lines = fixture.activity.slice(0, Math.ceil((fixture.activity.length * (at + 1)) / looks.length));
    return ok({ project, lines: lines.slice(-limit), total_lines_read: lines.length });
  },
  project_inbox_answer(args) {
    appendFileSync(calls, `${JSON.stringify({ tool: "project_inbox_answer", args })}\n`);
    if (!looks[at].show.questions.some((q) => q.id === args.id)) return refused(`No question ${args.id} is waiting in this project.`);
    answered.add(args.id);
    return ok({ ...fixture.answer, answered: args.id, shown: args.choice ?? args.text ?? (args.allow ? "Allowed" : "Not allowed") });
  },
  rebuild_stop() {
    appendFileSync(calls, `${JSON.stringify({ tool: "rebuild_stop" })}\n`);
    stopped = true;
    return ok({ stopping: project });
  },
};

createInterface({ input: process.stdin }).on("line", async (line) => {
  const msg = JSON.parse(line);
  if (msg.id === undefined) return;
  if (msg.method === "initialize") return send({ id: msg.id, result: fixture.initialize });
  if (msg.method !== "tools/call") return send({ id: msg.id, error: { code: -32601, message: `No method ${msg.method}` } });
  const tool = tools[msg.params.name];
  send({ id: msg.id, result: tool ? await tool(msg.params.arguments ?? {}) : refused(`No tool ${msg.params.name}`) });
});
