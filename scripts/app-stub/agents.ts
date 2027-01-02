// ?agents=made-up: three agent sessions of the person's (alto.agents.list and watch), each held by something else, so that a
// page's words for it are seen where they stand: a usage limit that ends today, one that ends another day, and a question
// on the host. The names are as long as people's get.
import type { AgentSession } from "../../packages/sdk/src/index.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const today = () => Math.min(Date.now() + 90 * MINUTE, new Date().setHours(23, 59, 0, 0));
const session = (n: number, name: string, held: Pick<AgentSession, "state" | "why" | "until">): AgentSession => ({ id: `as_${String(n).padStart(22, "0")}`, name, host: "Simon's Mac mini", provider: "Claude Code", startedHere: true, ...held });

export const madeUpSessions: AgentSession[] | undefined =
  new URLSearchParams(location.search).get("agents") === "made-up"
    ? [
        session(1, "Helper", { state: "idle", why: "limit", until: new Date(today()).toISOString() }),
        session(2, "Release notes and translations helper", { state: "idle", why: "limit", until: new Date(Date.now() + 3 * DAY).toISOString() }),
        session(3, "Reviewer", { state: "working", why: "asks" }),
      ]
    : undefined;
