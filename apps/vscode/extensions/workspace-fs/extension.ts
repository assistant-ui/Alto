// The workspace on this device: the file system for appos-device: URIs, kept in the app origin's IndexedDB
// (src/store.ts), with search in it (search.ts). It also contributes the "appos" language model vendor, whose model the
// workbench serves from the page (src/language-model.ts), and the Linux terminal profile (src/terminal.ts). A built-in extension (builtins.ts), so it runs in the
// extension host's worker, on the app's companion origin: the page makes its store calls (src/store-bridge.ts), over
// the port it gives this extension (src/options/store-port.ts).
import * as vscode from "vscode";
import { findMatches, fuzzyMatches, type Position, textOf } from "./search";
import { READY_COMMAND, SCHEME, StoreError } from "../../src/store";
import { storeOverPort } from "../../src/store-bridge";
import { terminalsOverPort } from "../../src/terminal";

/** The terminal profile and the command in package.json. */
const TERMINAL_PROFILE = "appos.linux";
const NEW_TERMINAL_COMMAND = "workspaceFs.newLinuxTerminal";

export function activate(context: vscode.ExtensionContext) {
  const changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  const fire = (type: vscode.FileChangeType, ...uris: vscode.Uri[]) => changed.fire(uris.map((uri) => ({ type, uri })));
  const port = context.messagePassingProtocol;
  // The terminal's Linux changes files on the page (src/terminal-fs.ts), which tells this provider so it can report them.
  const store = port && storeOverPort(port, (type, path) => fire(type, vscode.Uri.from({ scheme: SCHEME, path })));
  const terminals = port && terminalsOverPort(port);
  /** Runs a store call, with its errors as the FileSystemErrors the workbench understands. */
  const run = async <T>(uri: vscode.Uri, fn: (s: NonNullable<typeof store>) => Promise<T>): Promise<T> => {
    // A workbench started without the page's port (README, "VS Code") can't reach the workspace.
    if (!store) throw vscode.FileSystemError.Unavailable(uri);
    try {
      return await fn(store);
    } catch (error) {
      throw error instanceof StoreError ? vscode.FileSystemError[error.code](error.path === uri.path ? uri : uri.with({ path: error.path })) : error;
    }
  };

  const provider: vscode.FileSystemProvider = {
    onDidChangeFile: changed.event,
    // Every change comes through this provider, which reports it as it makes it.
    watch: () => new vscode.Disposable(() => {}),
    stat: (uri) => run(uri, async (s) => {
      const { type, ctime, mtime, size } = await s.call("stat", uri.path);
      return { type, ctime, mtime, size };
    }),
    readDirectory: (uri) => run(uri, (s) => s.call("readDirectory", uri.path)),
    readFile: (uri) => run(uri, (s) => s.call("readFile", uri.path)),
    createDirectory: async (uri) => {
      await run(uri, (s) => s.call("createDirectory", uri.path));
      fire(vscode.FileChangeType.Created, uri);
    },
    writeFile: async (uri, content, options) => {
      const created = await run(uri, (s) => s.call("writeFile", uri.path, content, options));
      fire(created ? vscode.FileChangeType.Created : vscode.FileChangeType.Changed, uri);
    },
    delete: async (uri) => {
      await run(uri, (s) => s.call("remove", uri.path));
      fire(vscode.FileChangeType.Deleted, uri);
    },
    rename: async (from, to, options) => {
      await run(from, (s) => s.call("rename", from.path, to.path, options));
      fire(vscode.FileChangeType.Deleted, from);
      fire(vscode.FileChangeType.Created, to);
    },
  };
  // Search goes through every file under each folder searched (Quick Open by path only, never reading files); the
  // workbench applies the include and exclude globs.
  const fileSearch: vscode.FileSearchProvider2 = {
    async provideFileSearchResults(pattern, options, token) {
      const found: vscode.Uri[] = [];
      for (const { folder } of options.folderOptions) {
        for (const path of await run(folder, (s) => s.call("pathsUnder", folder.path))) {
          if (found.length >= options.maxResults || token.isCancellationRequested) return found;
          if (fuzzyMatches(pattern, path.slice(folder.path.length + 1))) found.push(folder.with({ path }));
        }
      }
      return found;
    },
  };
  const range = (start: Position, end: Position) => new vscode.Range(start.line, start.character, end.line, end.character);
  const textSearch: vscode.TextSearchProvider2 = {
    async provideTextSearchResults(query, options, progress, token) {
      let count = 0;
      for (const { folder } of options.folderOptions) {
        for (const [path, entry] of await run(folder, (s) => s.call("filesUnder", folder.path))) {
          if (token.isCancellationRequested) return {};
          const text = options.maxFileSize && entry.size > options.maxFileSize ? undefined : textOf(entry.data);
          if (text === undefined) continue;
          const uri = folder.with({ path });
          for (const m of findMatches(text, query)) {
            if (++count > options.maxResults) return { limitHit: true };
            progress.report(new vscode.TextSearchMatch2(uri, [{ sourceRange: range(m.start, m.end), previewRange: range(m.previewStart, m.previewEnd) }], m.preview));
          }
        }
      }
      return { limitHit: false };
    },
  };

  // Linux (src/terminal.ts): each terminal relays its keys, output, size and close to a shell on the page.
  const linux = (open: NonNullable<typeof terminals>["open"]): vscode.ExtensionTerminalOptions => {
    const output = new vscode.EventEmitter<string>();
    const exit = new vscode.EventEmitter<number | void>();
    let shell: ReturnType<typeof open> | undefined;
    const pty: vscode.Pseudoterminal = {
      onDidWrite: output.event,
      onDidClose: exit.event,
      open: (size) => (shell = open(size?.columns ?? 80, size?.rows ?? 24, { output: (data) => output.fire(data), exit: (code) => exit.fire(code) })),
      handleInput: (data) => shell?.input(data),
      setDimensions: ({ columns, rows }) => shell?.resize(columns, rows),
      close() {
        shell?.close();
        output.dispose();
        exit.dispose();
      },
    };
    return { name: "Linux", pty, iconPath: new vscode.ThemeIcon("terminal-linux") };
  };

  context.subscriptions.push(
    changed,
    { dispose: () => store?.dispose() },
    { dispose: () => terminals?.dispose() },
    vscode.window.registerTerminalProfileProvider(TERMINAL_PROFILE, { provideTerminalProfile: () => terminals && new vscode.TerminalProfile(linux(terminals.open)) }),
    // With no process host on the web the workbench never opens the default profile itself: its Ctrl+` only shows the
    // panel, and New Terminal asks which profile. This command (package.json binds those keys to it) opens Linux.
    vscode.commands.registerCommand(NEW_TERMINAL_COMMAND, () => terminals && vscode.window.createTerminal(linux(terminals.open)).show()),
    vscode.workspace.registerFileSystemProvider(SCHEME, provider, { isCaseSensitive: true }),
    vscode.workspace.registerFileSearchProvider2(SCHEME, fileSearch),
    vscode.workspace.registerTextSearchProvider2(SCHEME, textSearch),
    // After the provider: the page runs it (src/workbench.ts) to know files open as files, not as text it can't save.
    vscode.commands.registerCommand(READY_COMMAND, () => true),
  );
}
