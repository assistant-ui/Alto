// A file's box over time: it stops when the file goes idle and wakes with its data, a call past the time limit ends
// it, and a listed host that answers with a private address (DNS rebinding) is refused.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { type Host, type Shell, type Signed, type SignedIn, newKey, rpc, signIn, signed, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;
let probe: Signed;
let id: string;
/** What this host's DNS says example.com is. */
let answer = ["127.0.0.1"];

before(async () => {
  host = await startHost({
    idleTimeoutMs: 500,
    sweepIntervalMs: 100,
    limits: { callMs: 3_000 },
    lookup: async (name) => (name === "example.com" ? answer : ["93.184.215.14"]),
  });
  shell = await startShell();
  me = await signIn(host, shell);
  probe = await signed(await newKey(), "probe", "Probe", 1, { network: ["example.com"] });
  id = (await me.client.create(probe.app, "Probe")).id;
});
after(async () => {
  await host?.close();
  await shell?.close();
});

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** `path`'s text, or undefined when the process it describes has just ended. */
const readProc = (path: string) => {
  try {
    return readFileSync(path, "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ESRCH") return undefined;
    throw e;
  }
};

/**
 * The running box's process id as this host sees it. On Linux the box is the first process of a process namespace of
 * its own, so the pid it reports is 1: it's found as this test's one descendant whose namespace pid is 1.
 */
async function boxPid(): Promise<number> {
  const own = (await rpc(me, probe.app, id, "pid")) as number;
  if (process.platform !== "linux") return own;
  assert.equal(own, 1);
  const found: number[] = [];
  const walk = (pid: number) => {
    const kids = readProc(`/proc/${pid}/task/${pid}/children`)?.split(" ").filter(Boolean).map(Number) ?? [];
    for (const kid of kids) {
      const nspid =
        /^NSpid:\s+(.*)$/m
          .exec(readProc(`/proc/${kid}/status`) ?? "")?.[1]
          ?.trim()
          .split(/\s+/) ?? [];
      if (nspid.length === 2 && nspid[1] === "1") found.push(kid);
      walk(kid);
    }
  };
  walk(process.pid);
  assert.equal(found.length, 1, `one box should be running; found ${found.join(", ") || "none"}`);
  return found[0]!;
}

/** Resolves once `pid` is gone; throws past `ms`. */
async function gone(pid: number, ms: number) {
  const deadline = Date.now() + ms;
  while (alive(pid)) {
    if (Date.now() > deadline) throw new Error(`box ${pid} still running after ${ms} ms`);
    await new Promise((r) => setTimeout(r, 50));
  }
}

test("an idle file's box stops, and the next call wakes it with its data", async () => {
  assert.equal(await rpc(me, probe.app, id, "count"), 1);
  const pid = await boxPid();
  assert.ok(alive(pid));
  await gone(pid, 10_000);
  assert.equal(await rpc(me, probe.app, id, "count"), 2);
  assert.notEqual(await boxPid(), pid);
});

test("a call past the box's time limit ends the box; the file goes on", async () => {
  const pid = await boxPid();
  await assert.rejects(rpc(me, probe.app, id, "spin"), { code: "box-call-timeout", status: 503 });
  await gone(pid, 5_000);
  assert.equal(await rpc(me, probe.app, id, "count"), 3);
});

test("a listed host whose name now answers with a private address is refused", async () => {
  answer = ["127.0.0.1"];
  const r = (await rpc(me, probe.app, id, "net", "https://example.com/")) as { ok?: { status: number; start: string } };
  assert.equal(r.ok?.status, 403);
  assert.match(r.ok!.start, /resolves to a private address/);
});

test("the box's fetch goes to the address the check answered, never to a second lookup's", async () => {
  // The check sees 1.1.1.1 (public); the system's own DNS says example.com is elsewhere. Sent to 1.1.1.1, the request
  // gets Cloudflare's refusal (error 1034) or a failed handshake; a fetch that looked the name up again would get
  // example.com's own page (200). Needs the internet.
  answer = ["1.1.1.1"];
  const r = (await rpc(me, probe.app, id, "net", "https://example.com/")) as { ok?: { status: number; start: string }; error?: string };
  assert.notEqual(r.ok?.status, 200, `reached example.com itself: ${JSON.stringify(r.ok)}`);
});
