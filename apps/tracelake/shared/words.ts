// Words for times, sizes, counts, token counts and sessions, as the page writes them.

import { otherYear } from "alto-ui/by-day";
import { fromTable } from "alto-ui/from-table";

export const size = (bytes: number) =>
  bytes < 1024 ? `${bytes} B` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : bytes < 1024 ** 3 ? `${(bytes / 1024 ** 2).toFixed(1)} MB` : `${(bytes / 1024 ** 3).toFixed(2)} GB`;

export const tokens = (n: number) => (n < 1000 ? String(n) : n < 1e6 ? `${(n / 1e3).toFixed(n < 1e4 ? 1 : 0)}k` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)}M` : `${(n / 1e9).toFixed(1)}B`);

/** `n` and its noun, singular for one: "1 file", "2 files". */
export const count = (n: number, noun: string) => `${n.toLocaleString("en")} ${n === 1 ? noun : `${noun}s`}`;

export const when = (at: string) => new Date(at).toLocaleString("en", { month: "short", day: "numeric", ...otherYear(Date.parse(at)), hour: "numeric", minute: "2-digit" });

/** The folder a session ran in, as its project: the last part of its path. */
export const projectOf = (s: { cwd?: string }) => (s.cwd ? s.cwd.split("/").filter(Boolean).pop() : undefined);
const AGENT: Record<string, string> = { "claude-code": "Claude Code", "antigravity-cli": "Antigravity" };
export const agentName = (agent: string) => fromTable(AGENT, agent) ?? agent;
