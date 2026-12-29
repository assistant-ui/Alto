/**
 * Which CLI runs the Board module's code: this one, the Alto CLI. The Board CLI's own copy of this file
 * (assistant-ui/board packages/cli/src/edition.ts) says "board" and what asks it; `pnpm -C packages/cli sync:board` leaves this one out.
 */

/** `cli` is also the command, as the CLI's own lines name it. */
export const edition: { cli: "board" | "alto" } = { cli: "alto" };

/** The Alto CLI runs this code. */
export const alto = () => edition.cli === "alto";

/**
 * The Alto CLI's own commands, the same for every app, at its top level (alto attach): each runs in the Board module
 * (cli.ts, the Board CLI's copy), since the Board is the one app with events, hooks and a sign-in of its own here.
 * The Board's other commands run as alto board <command>.
 */
export const OWN = new Set(["login", "logout", "whoami", "attach", "detach", "stream", "monitor", "events", "ping", "hook", "pair", "devices", "rename", "leave", "connect", "skill", "agent", "channel", "update"]);

/** The line that runs the Board command `line` ("attach <url>") in this CLI: every hint names a command through it. */
export const cmd = (line: string) => `alto ${OWN.has(line.split(" ")[0]!) || line === "help" ? "" : "board "}${line}`;

/** The folder, in an install's lib, that keeps each release this CLI updated itself to in a folder of its own (self-update.ts). */
export const RELEASES = "alto-cli-releases";

/**
 * Where this CLI is installed, when its code runs from `running`: the package's folder in npm's global one. A release it
 * updated itself to runs from `<prefix>/lib/alto-cli-releases/<release>/lib/node_modules/alto-cli`, which
 * `<prefix>/lib/node_modules/alto-cli` links to: that link, the same for every release.
 */
export const installedDir = (running: string): string => {
  const [lib, inRelease] = running.split(`/${RELEASES}/`);
  return inRelease === undefined ? running : `${lib}/${inRelease.split("/").slice(2).join("/")}`;
};
