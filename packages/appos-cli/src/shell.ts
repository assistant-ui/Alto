// A copy of assistant-ui/board packages/cli/src/shell.ts at ca9e28e6a3e3ce62279e7ab35c605687d2d94c9a: change it there, then pnpm -C packages/appos-cli sync:board.
/** Shell words, as a POSIX shell reads them back. No Node imports: a page's code may use it too. */

/** A word bare when it is plain, else single-quoted. */
export const shellWord = (word: string): string => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);

/** A command: each argument quoted unless it is plain. */
export const shellLine = (argv: string[]): string => argv.map(shellWord).join(" ");
