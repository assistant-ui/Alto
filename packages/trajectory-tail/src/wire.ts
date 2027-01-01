//   State (the main document)
//     { info,                                  what heads the page: the trajectory's title, agent and end
//       tree,                                  the trajectory's node (its model, status, totals), its children the steps
//                                              after the sealed chunks (the tail), each a step node, kept as they change
//       chunks: [{ key, from, to, digest }],   its sealed steps: 64 at a time, each a keyed document
//                                              (a long log's last ones first, the earlier ones put before them after)
//       ingest: { bytes, lines, at } }
//   Keyed documents  ["<trajectory id>", "<n>"] → { steps: StepNode[] }: chunk n, steps from..to-1. A client includes
//                    the ones it shows (include / exclude). A sealed chunk is mounted again whole when one of its steps'
//                    nodes changes (a late tool result, a rewind past it, a notification or skill's instructions that a
//                    later step folds onto one of its calls).
//   Commands         include(keys), exclude(keys)
import type { TrajectoryNode } from "@assistant-ui/trajectory/tree";

export type ChunkRef = { key: [string, string]; from: number; to: number; digest: string };
/** What heads the page beside the tree's status and totals, from the trajectory's own header. */
export interface Info {
  title?: string;
  /** The agent that wrote it (claude-code, antigravity-cli, codex). */
  agent?: string;
  /** Its last step's time, which tells a stopped "running" one apart. */
  end?: string;
}
export interface State {
  info: Info | null;
  tree: TrajectoryNode | null;
  chunks: ChunkRef[];
  ingest: { bytes: number; lines: number; at: string | null };
}
export type Commands = {
  include(keys: [string, string][]): void;
  exclude(keys: [string, string][]): void;
};
