/** What a sandbox holds at most: its files, and the letters of one's path. */
export const SANDBOX = { files: 24, path: 80 };
/** One of a sandbox's files: where it is, folders and name with a stroke between them, and what it holds. */
export type SandboxFile = { path: string; text: string };
/** A file's path: names of letters, digits, . - and _ with a stroke between them, none of them only dots. */
const PATH = /^(?!\.+(\/|$))(?!.*\/\.+(\/|$))[\w.-]+(\/[\w.-]+)*$/;
/** Why a path can't be a sandbox file's, in words for whoever wrote it; undefined when it can. */
export const pathProblem = (path: string): string | undefined =>
  path.length > SANDBOX.path || !PATH.test(path) ? `A file's path is at most ${SANDBOX.path} letters, digits, . - or _, with / between its folders: src/main.js.` : undefined;
