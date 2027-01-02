#!/usr/bin/env node
// Within seconds, on stops the Assistant before each new step in everyone's files and apps, even on open pages.
// Chat still answers. A step that already had its yes still goes through.
//   ~/.nomos/coordinator/bin/cloudflare node scripts/assistant-stop.mjs [status]   look only
//   ~/.nomos/coordinator/bin/cloudflare node scripts/assistant-stop.mjs on         stop
//   ~/.nomos/coordinator/bin/cloudflare node scripts/assistant-stop.mjs off        resume
import { API, checkRunner, workerConfig } from "./deploy/promote.mjs";

const token = process.env.CLOUDFLARE_API_TOKEN;
const [action = "status", ...extra] = process.argv.slice(2);
const command = "~/.nomos/coordinator/bin/cloudflare node scripts/assistant-stop.mjs";
const secret = "ALTO_ASSISTANT_STOP";
let writing = false;

try {
  if (extra.length || !["status", "on", "off"].includes(action)) throw new Error(`Expected status, on or off. Run ${command} status.`);
  if (!token) throw new Error(`CLOUDFLARE_API_TOKEN is missing. Run ${command} ${action}.`);
  const { account_id, name } = await workerConfig("workers/cloud");
  const url = `${API}/accounts/${account_id}/workers/scripts/${name}/secrets`;

  async function request(method) {
    const res = await fetch(method === "DELETE" ? `${url}/${secret}` : url, {
      method,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      ...(method === "PUT" && { body: JSON.stringify({ name: secret, type: "secret_text", text: "1" }) }),
      // A deletion may wait for approval. Even with HTTP 200 the answer can be a refusal.
      ...(method === "GET" && { signal: AbortSignal.timeout(15_000) }),
    });
    const text = await res.text();
    let answer;
    try {
      answer = JSON.parse(text);
    } catch {
      throw new Error(text || `Cloudflare returned HTTP ${res.status} with no answer.`);
    }
    if (!res.ok || answer?.success !== true) throw new Error(text);
    return answer.result;
  }

  const deploy = action !== "status" && (await checkRunner());
  if (deploy) throw new Error(`${deploy}. When it finishes, run ${command} ${action}.`);
  if (action !== "status") {
    writing = true;
    await request(action === "on" ? "PUT" : "DELETE");
  }
  const secrets = await request("GET");
  if (!Array.isArray(secrets) || secrets.some((s) => !s?.name)) throw new Error("Cloudflare did not return the secret names.");
  const set = secrets.some((s) => s.name === secret);
  console.log(`Assistant stop is ${set ? "on" : "off"}.`);
  if (writing && set !== (action === "on")) throw new Error("The stop does not match the request.");
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(token ? message.replaceAll(token, "[redacted]") : message);
  console.error(writing ? `Not known whether it took: run ${command} status` : "Nothing changed.");
  process.exitCode = 1;
}
