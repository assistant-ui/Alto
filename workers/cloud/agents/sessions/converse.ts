// What a file's app may do with the session it started: read its conversation and stop its turn, and write to its agent
// (alto.agents.watchConversation, interrupt, send).
import type { CloudExports } from "../../platform/rpc";
import { fileToOpen } from "./open-file";

/** A file, by its app and LiveWorker. */
export type FileOf = { app: string; lw: string };

/**
 * Only the file the session was started from, with the person's yes to it on the start sheet (startedBy), while the
 * session is live and has it open, and `user`, whose session it is, may open the file: none in Trash. "gone": no such
 * session for this file; "no": it has no such yes.
 */
export async function mayConverse(exports: CloudExports, user: string, id: string, { app, lw }: FileOf, what: "conversation" | "writes"): Promise<"yes" | "no" | "gone"> {
  const file = await fileToOpen({ app, lw }, user, "", exports);
  const v = file && (await exports.AgentSession.getByName(id).view(user));
  if (!file || !v || v.ended !== undefined || !v.files.some((f) => !f.kind && f.app === file.app && f.lw === file.lw)) return "gone";
  const by = v.startedBy;
  return by?.[what] && by.app === file.app && by.lw === file.lw ? "yes" : "no";
}
