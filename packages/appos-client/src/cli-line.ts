// An app's own CLI (manifest appos.cli, docs/appos-cli.md "An app's own CLI"): where it is published and the line that
// installs it. Apart from index.ts, which needs a page, so a build config on Node (an app's cli/vite.config.ts) can use
// it too; a page gets the line from appos.cliLine.

/** A CLI's command name, which goes into its URL and, unquoted, into the line that installs it. */
const COMMAND = /^[a-z][a-z0-9-]{0,31}$/;

/**
 * Where an app's command-line tool is published (manifest `appos.cli`, docs/appos-cli.md "An app's own CLI"): beside the
 * app's DID document, `<did:web base>/<command>.mjs`, one file that runs on Node with nothing installed. Undefined for
 * an app whose DID isn't did:web.
 */
export function cliUrl(did: string, command: string): string | undefined {
  if (!did.startsWith("did:web:") || !COMMAND.test(command)) return undefined;
  const [host, ...path] = did.slice("did:web:".length).split(":").map(decodeURIComponent);
  return host ? `https://${host}${path.map((p) => `/${encodeURIComponent(p)}`).join("")}/${command}.mjs` : undefined;
}

/** A word as a POSIX shell reads it back exactly: single-quoted unless it is plainly safe. */
const shellWord = (w: string) => (/^[A-Za-z0-9_./:@%+=,-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`);

/**
 * The one line a person pastes into a terminal to get the CLI of the app with this DID and run it: it downloads its
 * cliUrl to ~/.local/bin/<command>, makes it runnable and runs it with `args`. Running it again updates the CLI. Needs
 * Node and curl, nothing else. Undefined where cliUrl is: a DID that isn't did:web, or a command that isn't a name.
 */
export function cliInstallLine(did: string, command: string, args: readonly string[] = []): string | undefined {
  const url = cliUrl(did, command);
  if (!url) return undefined;
  const bin = `~/.local/bin/${command}`;
  return [`mkdir -p ~/.local/bin`, `curl -fsSL ${shellWord(url)} -o ${bin}`, `chmod +x ${bin}`, [bin, ...args.map(shellWord)].join(" ")].join(" && ");
}
