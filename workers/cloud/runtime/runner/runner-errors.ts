/** The file may not run (AppRunner #mayRun): it is in Trash, purged, never made, or a fork still being copied. */
export class FileGone extends Error {
  constructor() {
    super("This file was deleted.");
  }
}
