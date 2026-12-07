// Bakeoff's words for times, sizes, runs and errors, which the run list, a run's page and its files share.
import { AGENTS, type Run } from "../backend/src/store";

export const plural = (n: number, word: string) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;
export function ago(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return new Date(at).toLocaleDateString("en", { month: "short", day: "numeric" });
}
export function took(from: number, to: number): string {
  const s = Math.round((to - from) / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
export const size = (bytes: number) => (bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/** Who made a run's files: its agent, or Craft Anything (which runs its own). */
export const makerOf = (run: Run) => (run.craft ? "Craft Anything" : AGENTS[run.agent]);
/** A web address's host (example.com), or the address as it is if it isn't one. */
export const hostOf = (address: string) => (URL.canParse(address) ? new URL(address).host : address);

/** What a run is, in a line: its prompt, or for a convert run, what it makes. */
export const titleOf = (run: Run) => (run.from === undefined ? run.prompt : `Make run ${run.from}'s output an appOS app${run.app ? `: ${run.app.name}` : ""}`);

/** What went wrong, in the words it came with: a CloudError or a command the file refused says its own message. */
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
