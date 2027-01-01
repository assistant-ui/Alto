import type { Alone } from "./alone.ts";
import { keptBuild, runnableBuild } from "./bundles.ts";
import { armSchedules, hostDir } from "./file-database.ts";
import { fail } from "./http.ts";
import { movedSince, releaseLess, releaseOf } from "./kit.ts";
import type { Moves } from "./moved.ts";
import type { FileRow } from "./store.ts";
import { heldBack } from "./updates.ts";
import { Withdrawn } from "./withdrawn.ts";
import type { NotWoken, createWakes } from "./wakes.ts";
import { releaseLabel } from "../../app-bundle/src/swbn/release.ts";

export function fileBuilds(
  scheduleOptions: Parameters<typeof armSchedules>[0],
  wakes: Pick<ReturnType<typeof createWakes>, "readEnded">,
  alone: Alone,
  moves: Pick<Moves, "allow">,
) {
  const { store, dataDir, unarmed, restores } = scheduleOptions;

  /** Settles which build a file's data is from and sets its next wake, or says why it couldn't. */
  async function readSchedules(file: FileRow, timeoutMs?: number): Promise<NotWoken | undefined> {
    try {
      await armSchedules(scheduleOptions, file, timeoutMs);
    } catch (e) {
      // SQLite's own words for a folder it may not write are "disk I/O error": the path says where to look.
      const why = e instanceof Error ? e.message : String(e);
      return { why: `could not read its schedules in ${hostDir(dataDir, file.id)}: ${why}` };
    }
  }

  /**
   * The build the shell runs (x-alto-client-hash) against the file's: a newer one the host keeps moves the file to it.
   * Once a file has run, it never moves to a build older than its own. Only the owner's call moves it (`isOwner`): a
   * view-only one waits, since the move runs the app's onUpgrade on the file's data. What the app's feed lists, updates.ts
   * moves it to; a build whose own code failed on the file there isn't tried by a call either, nor one the program holds back, nor one its publisher withdrew. `file` is settled (settle), as a row behind
   * its file's data would be refused for a build the file isn't on.
   */
  async function gate(
    file: FileRow,
    hash: string | null,
    isOwner: boolean,
  ): Promise<Response | undefined> {
    if (!hash) return fail(400, "client-version", "Send x-alto-client-hash: the hash of the build the shell runs.");
    const build = await keptBuild({ store, dataDir }, hash);
    if (!build || build.did !== file.did) return fail(409, "bundle-unknown", "Send this build of the app first.", { hash });
    if (hash === file.build) return;
    const running = store.build(file.build);
    // The owner's own newer client is the owner's approval, as in the cloud; an older one is served by the newer build.
    const newer = running && releaseLess(releaseOf(running.record), releaseOf(build.record));
    // A build signed as a DID the app moved from takes over no file: the file's own serves its page.
    const movedTo = () => movedSince(build.record, store.didsOf(file.did));
    const held = heldBack(store, file, build.record);
    const runs = running && (await runnableBuild({ store, dataDir }, file.build));
    if ((!newer || movedTo() || file.failed === hash || held) && runs) return;
    const to = await moves.allow(build, true).catch((e: unknown) => {
      if (e instanceof Withdrawn) return e;
      throw e;
    });
    if (to instanceof Withdrawn && runs) return;
    // Recovery and the publisher's answer can take long enough for another call to switch builds or delete the file.
    const current = store.file(file.id);
    if (!current) return fail(404, "no-actor", "There's no such live file here.");
    if (current.build !== file.build || current.failed !== file.failed || current.held?.at !== file.held?.at) return gate(current, hash, isOwner);
    if (held) return fail(409, "build-gone", "This file is held on an older build of the app, and that build's files are gone from this host. Send that build again.", { hash: file.build });
    // The file's build can't run here (its files are gone). The shell's own build takes over unless it's older and the
    // file has run: older code never runs on data a newer build's onUpgrade changed, and one that failed or was cut
    // short may have changed some with file.ran still naming the build before it.
    if (current.ran && (!running || releaseLess(releaseOf(build.record), releaseOf(running.record))))
      return fail(409, "build-gone", "This file is on a newer build of the app than this one, and that build's files are gone from this host. Open it from an Alto that runs that build; it sends the build again.", { hash: file.build });
    // Asked again after the waits: the move may have been taken meanwhile.
    const moved = movedTo();
    if (moved) return fail(409, "moved", `This app moved to ${moved}. Open the file from there; that Alto sends a build that can run it.`, { to: moved });
    if (to instanceof Withdrawn) return fail(to.status, to.code, to.message);
    if (!isOwner)
      return fail(409, "upgrade-pending", `This file isn't on version ${releaseLabel(releaseOf(build.record))} of the app yet. Open the file itself to update it.`);
    if (alone.held(file.id)) {
      await alone.free(file.id);
      const then = store.file(file.id);
      return then ? gate(then, hash, isOwner) : fail(404, "no-actor", "There's no such live file here.");
    }
    store.moveTo(file.id, to.build);
  }

  /** The cloud's check (app-runner.ts): a build whose backend dropped the file's class runs nothing for it. */
  function classGone(row: FileRow | undefined): Response | undefined {
    if (!row) return fail(404, "no-actor", "There's no such live file here.");
    const { id } = row;
    const record = store.build(row.build)?.record;
    const restoreError = restores.get(id);
    if (restoreError && record) {
      const error = restoreError(record);
      if (error) return fail(error.status, error.code, error.message);
      // The owner selected a build at least as new as the missing one.
      restores.delete(id);
    }
    if (record?.backend?.classes.includes(row.className)) return undefined;
    return fail(404, "no-class", `This app's backend has no class ${row.className}.`);
  }

  /**
   * The file on the build its data is from. A startup read that failed can leave the row on an older build, whose release,
   * classes, MCP or missing files say nothing about the file. So read it again before asking them, without waiting for a
   * lock. A file's start calls settleBuild too, in its own database.
   */
  async function settle(id: string): Promise<FileRow | undefined> {
    await alone.free(id);
    const file = store.file(id);
    if (file && unarmed.has(id)) {
      const failed = await readSchedules(file, 0);
      if (store.file(id)) wakes.readEnded(id, failed);
    }
    return store.file(id);
  }

  /** The settled file for a caller that can't move it to another build, or why nothing of it can run. */
  async function settledFile(id: string): Promise<FileRow | Response> {
    const file = await settle(id);
    return classGone(file) ?? file!;
  }

  /** Why the shell's call can't run. The settled build's own refusal comes after gate, which may move the file off it. */
  async function checkCall(
    id: string,
    request: Request,
    isOwner: boolean,
  ): Promise<Response | undefined> {
    const hash = request.headers.get("x-alto-client-hash");
    const file = await settle(id);
    const refused = file && (await gate(file, hash, isOwner));
    if (refused) return refused;
    const current = store.file(id);
    // Another call or a retried read may have selected a build that gate hasn't checked.
    if (file && current && current.build !== file.build && current.build !== hash)
      return checkCall(id, request, isOwner);
    return classGone(current);
  }

  return { readSchedules, classGone, settle, settledFile, checkCall };
}
