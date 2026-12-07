// A craft run's start, allowed (craft.ts runs this inside a container of its own, as `node`, with no network and no
// token, the run's folder at /work). Craft Anything asks the person before rebuild_start runs a coding agent, as an
// approval in its MCP server's inbox (/work/inbox); the project doesn't exist yet, so project_show can't see it, and
// the person already said yes by queuing the run. This answers that one approval the way Craft Anything's own app
// does: an answer file beside the request (its inbox.rs). argv[1] is JSON, { inbox, waitMs }. It prints one JSON
// line, { answered }: the request's id, or null if none came in waitMs.
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const { inbox, waitMs } = JSON.parse(process.argv[1]);
const until = Date.now() + waitMs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (;;) {
  const asked = existsSync(inbox) ? readdirSync(inbox).filter((f) => f.endsWith(".request.json")) : [];
  for (const f of asked) {
    let request;
    try {
      request = JSON.parse(readFileSync(join(inbox, f), "utf8"));
    } catch {
      continue; // Still being written.
    }
    if (request.action !== "tool:rebuild_start" || !/^[\w-]+$/.test(String(request.id))) continue;
    const answer = join(inbox, `${request.id}.answer.json`);
    if (existsSync(answer)) continue;
    writeFileSync(answer, JSON.stringify({ allow: true, always: false }));
    process.stdout.write(`${JSON.stringify({ answered: request.id })}\n`);
    process.exit(0);
  }
  if (Date.now() > until) break;
  await sleep(200);
}
process.stdout.write(`${JSON.stringify({ answered: null })}\n`);
