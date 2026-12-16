// What a stranger who can reach the host, or an app's own code, can't do to it: guess the password faster than the
// lockout allows, crowd out sign-ins, fill the proofs it remembers, restart or multiply boxes, or write to the owner's
// terminal.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { authorizeUrl, discoverHost, dpopProof, newAuthorization, newDpopKey } from "../src/kit.ts";
import { nodeTooOld, printable } from "../src/server.ts";
import { replayStore } from "../src/dpop.ts";
import { keepBundle } from "../src/bundles.ts";
import { type Host, type Shell, type Signed, type SignedIn, PASSWORD, approve, call, newKey, rpc, signIn, signed, startHost, startShell } from "./helpers.ts";

let host: Host;
let shell: Shell;
let me: SignedIn;
let probe: Signed;
const lines: string[] = [];

before(async () => {
  host = await startHost({ maxBoxes: 3, log: (line) => lines.push(line) });
  shell = await startShell();
  me = await signIn(host, shell);
  probe = await signed(await newKey(), "probe", "Probe", 1);
});
after(async () => {
  await host?.close();
  await shell?.close();
});

async function authorization(h: Host) {
  const info = await discoverHost(h.origin, shell.fetch);
  const a = await newAuthorization();
  return { ...a, url: authorizeUrl(info, { clientId: shell.clientId, redirectUri: shell.redirectUri, challenge: a.challenge, state: a.state }) };
}

test("guesses sent together get one password check between them", async () => {
  const own = await startHost();
  try {
    const a = await authorization(own);
    const answers = await Promise.all(Array.from({ length: 20 }, () => approve(a.url, "not the password")));
    const statuses = answers.map((r) => r.status).sort();
    assert.equal(statuses.filter((s) => s === 401).length, 1, `checked: ${statuses.join(",")}`);
    assert.equal(statuses.filter((s) => s === 429).length, 19);
    // The one check is over: the owner's next try is checked.
    const right = await approve(a.url, PASSWORD);
    assert.equal(right.status, 303);
  } finally {
    await own.close();
  }
});

test("the approve form's request is the host's own: one changed or made up is refused", async () => {
  const a = await authorization(host);
  const html = await (await fetch(a.url)).text();
  const sealed = /name="request" value="([^"]+)"/.exec(html)![1]!;
  const [body, sig] = sealed.split(".");
  const forged = JSON.parse(Buffer.from(body!, "base64url").toString()) as { redirectUri: string };
  forged.redirectUri = "https://evil.example/accounts";
  for (const request of [`${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`, "made-up", `${body}.`]) {
    const res = await fetch(`${host.origin}/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: host.origin },
      body: new URLSearchParams({ request, password: PASSWORD, decision: "approve" }),
    });
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("location"), null);
  }
});

test("a token request with no good code never reaches the proofs the host remembers", async () => {
  const a = await authorization(host);
  const key = await newDpopKey();
  const tokenUrl = `${host.origin}/appos-host/v1/token`;
  const proof = await dpopProof(key, "POST", tokenUrl);
  const post = (code: string) =>
    fetch(tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: shell.origin, dpop: proof },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: a.verifier,
        client_id: shell.clientId,
        redirect_uri: shell.redirectUri,
      }),
    });
  const bad = await post("not-a-code");
  assert.equal(bad.status, 400);
  assert.equal(((await bad.json()) as { error: string }).error, "invalid_grant");
  // The same proof still redeems a real code: the refused request didn't spend its jti.
  const back = new URL((await approve(a.url, PASSWORD)).headers.get("location")!);
  const good = await post(back.searchParams.get("code")!);
  assert.equal(good.status, 200, await good.clone().text());
});

test("a full replay store refuses new proofs until the soonest expires, then takes them", () => {
  const replay = replayStore(2);
  assert.ok(replay.use("a", 100, 0));
  assert.ok(replay.use("b", 200, 0));
  assert.equal(replay.use("c", 300, 50), false);
  assert.equal(replay.use("c", 300, 99), false);
  assert.ok(replay.use("c", 300, 100));
  assert.equal(replay.use("b", 300, 100), false);
});

test("a caller's pinboard-* headers don't reach the host's router: the box keeps running", async () => {
  const { id } = await me.client.create(probe.app, "Probe");
  const pid = (await rpc(me, probe.app, id, "pid")) as number;
  for (const epoch of ["5", "6", "7"]) {
    const res = await call(me, probe.app, id, "/whoami", { headers: { "pinboard-epoch": epoch, "pinboard-from": "x" } });
    assert.equal(res.status, 200);
  }
  assert.equal(await rpc(me, probe.app, id, "pid"), pid);
});

test("past --max-boxes, a file waits with host-busy; the running ones go on", async () => {
  const ids: string[] = [];
  for (let i = 0; i < 3; i++) ids.push((await me.client.create(probe.app, "Probe")).id);
  // The test before left one box running: with it, these fill the host's 3.
  const settled = await Promise.allSettled(ids.map((id) => rpc(me, probe.app, id, "count")));
  const busy = settled.filter((s) => s.status === "rejected");
  assert.equal(busy.length, 1);
  const err = (busy[0] as PromiseRejectedResult).reason as { code: string; status: number };
  assert.equal(err.code, "host-busy");
  assert.equal(err.status, 503);
});

test("a newer build that dropped the file's class runs nothing for it: no-class, as in the cloud", async () => {
  const own = await startHost();
  try {
    const s = await signIn(own, shell);
    const key = await newKey();
    const v1 = await signed(key, "probe", "Probe", 1);
    const v2 = await signed(key, "probe", "Other", 2);
    const { id } = await s.client.create(v1.app, "Probe");
    assert.equal(await rpc(s, v1.app, id, "count"), 1);
    await assert.rejects(rpc(s, v2.app, id, "count"), (e: { code: string; status: number }) => e.code === "no-class" && e.status === 404);
    const res = await call(s, v2.app, id, "/whoami");
    assert.equal(res.status, 404);
  } finally {
    await own.close();
  }
});

test("shells sending the same new build at once all get it kept", async () => {
  const fresh = await signed(await newKey(), "probe", "Probe", 1);
  const o = { store: host.host.store, dataDir: host.dataDir, now: Date.now() };
  const kept = await Promise.allSettled(Array.from({ length: 10 }, () => keepBundle(o, fresh.did, fresh.hash, fresh.bytes)));
  assert.deepEqual(
    kept.filter((k) => k.status === "rejected").map((k) => String((k as PromiseRejectedResult).reason)),
    [],
  );
  assert.ok(host.host.store.build(fresh.hash));
});

test("what an app writes reaches the owner's terminal as text, never as escape sequences or new lines", async () => {
  await me.client.errorReports(probe.app, [{ code: "x\u001b[2J", message: "\u001b]52;c;cHduZWQ=\u0007\n[apposd] forged line‮", count: 1 }]);
  const line = lines.find((l) => l.startsWith(`page error in ${probe.did}`));
  assert.ok(line, lines.join("\n"));
  // oxlint-disable-next-line no-control-regex -- control characters are what this finds.
  assert.doesNotMatch(line, /[\u0000-\u001f\u007f-\u009f‮]/);
  assert.match(line, /\\u001b\]52;c;cHduZWQ=\\u0007\\u000a\[apposd\] forged line\\u202e/);
  assert.equal(printable("tab\tstays"), "tab\tstays");
});

test("a Node too old for the box's storage is refused at start, with what to do", () => {
  assert.match(nodeTooOld("23.11.0") ?? "", /^Boxes need Node 24 or later; this is Node 23\.11\.0\. Upgrade it/);
  assert.equal(nodeTooOld("24.0.0"), undefined);
  assert.equal(nodeTooOld("26.13.1"), undefined);
});
