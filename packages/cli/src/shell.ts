/** Shell words, as a POSIX shell reads them back. No Node imports: a page's code may use it too. */

/** A word in single quotes, each of its own quotes closed, escaped and reopened. */
export const quoted = (word: string): string => `'${word.replace(/'/g, `'\\''`)}'`;

/** A word bare when it is plain, else `quoted`. One that starts with = isn't plain: zsh reads =ls as the path of ls. */
export const shellWord = (word: string): string => (/^(?!=)[\w@%+=:,./-]+$/.test(word) ? word : quoted(word));

/** A command: each argument quoted unless it is plain. */
export const shellLine = (argv: string[]): string => argv.map(shellWord).join(" ");

/** A flag and its value, as args.ts reads them: with = where the value starts with --, which would read as the next flag. */
export const shellFlag = (name: string, value: string): string => `--${name}${value.startsWith("--") ? "=" : " "}${shellWord(value)}`;
