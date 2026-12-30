/** The file may not run (AppRunner #mayRun): it is in Trash, purged, never made, or a fork still being copied. */
export class FileGone extends Error {
  constructor() {
    super("This file was deleted.");
  }
}

/** Which code of the app's failed before anything was asked of it: its constructor, or its onUpgrade. */
export type AppFailed = "start failed" | "update failed";

/**
 * What was to be asked never got to the app (AppRunner #asked): why. `app`: its own code before that was the reason, the
 * constructor or onUpgrade, which failed, or one of them still "runs". Without it, it is something of ours, and no app code ran.
 */
export class Unreached extends Error {
  readonly why: unknown;
  readonly app?: AppFailed | "runs";
  constructor(why: unknown, app?: AppFailed | "runs") {
    super(why instanceof Error ? why.message : String(why));
    this.why = why;
    this.app = app;
  }
}
