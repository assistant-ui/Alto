// The calls of alto.files (index.ts), which the build tools look for in an app's code (apis.ts). Nothing to import:
// index.ts reads it as a type, apis.ts in Node.

/**
 * Every call of alto.files, by name: index.ts fails to compile while this and alto.files differ, so a call added
 * there can't be missed here.
 */
export const FILES_CALLS = [
  "open",
  "list",
  "recent",
  "create",
  "all",
  "openInApp",
  "closeOpenWeb",
  "rename",
  "move",
  "delete",
  "share",
  "history",
  "fork",
  "trash",
  "restore",
  "purge",
  "newFile",
  "emptyTrash",
  "addToHome",
  "folders",
] as const;
