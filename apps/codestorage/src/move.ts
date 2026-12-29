// A repository on this device (v1) going to the server: its history into an
// empty server repository, then checked there before anything of it may leave
// this device (main.tsx adopt()). The v1 path, and this with it, goes Jan 12,
// 2027: a v1 repository moves itself to the server when it is opened until
// then (main.tsx start()).
import type { RepoFs } from "../shared/fs";
import type { Repo } from "../shared/git";
import type { ServerRepo } from "./server";

/** Which step of a move failed: a fixed word, so it can go to Alto (alto.reportError) with nothing people wrote. */
export type MoveStep = "send" | "read-back" | "mismatch-branch-count" | "mismatch-commit" | "mismatch-default-branch";

export class MoveFailed extends Error {
  constructor(
    readonly step: MoveStep,
    readonly why?: unknown,
  ) {
    super(why instanceof Error ? why.message : why === undefined ? `The move failed at ${step}.` : String(why));
  }
}

const at = async <T>(step: MoveStep, work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (e) {
    throw e instanceof MoveFailed ? e : new MoveFailed(step, e);
  }
};

/**
 * Sends `old`'s history to `server` (an empty repository) as a bundle, then reads it back from the server: the same
 * branches by name, each at the same commit with the same history, and the same default branch by name. A bundle
 * carries HEAD as a commit, not a name, so the server guesses the default branch (main or master first when they share
 * its commit): it is set by name after the import. Throws MoveFailed on anything missing or different, so the caller
 * deletes `old` only after this returns.
 */
export async function bringIn(old: Repo<RepoFs>, server: ServerRepo): Promise<void> {
  const branches = await old.branches();
  const want = new Map<string, string>();
  for (const b of branches) {
    const oid = await old.head(b);
    if (oid) want.set(b, oid);
  }
  const defaultBranch = await old.defaultBranch();
  await at("send", async () => {
    const bundle = await old.exportBundle();
    if (!bundle) return;
    await server.importBundle(bundle);
    if ((await server.refs(true)).head !== defaultBranch && want.has(defaultBranch)) await server.setDefaultBranch(defaultBranch);
  });
  const refs = await at("read-back", () => server.refs(true));
  const got = Object.entries(refs.branches);
  if (got.length !== want.size) throw new MoveFailed("mismatch-branch-count");
  for (const [b, oid] of want) {
    if (refs.branches[b] !== oid) throw new MoveFailed("mismatch-commit");
    const [here, there] = await at("read-back", () => Promise.all([old.log(b), server.log(b)]));
    if (here.length !== there.length || here.some((c, i) => c.oid !== there[i]!.oid)) throw new MoveFailed("mismatch-commit");
  }
  if (want.has(defaultBranch) && refs.head !== defaultBranch) throw new MoveFailed("mismatch-default-branch");
  const description = await old.description();
  if (description) await at("send", () => server.setDescription(description));
}
