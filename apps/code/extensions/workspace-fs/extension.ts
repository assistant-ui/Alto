// The workspace on this device: the file system for appos-device: URIs, kept in the app origin's IndexedDB,
// with search in it. It also contributes the "appos" language model vendor, whose model the
// workbench serves from the page, and the Linux terminal profile. A built-in extension, so it runs in the
// extension host's worker, on the app's companion origin: the page makes its store calls, over
// the port it gives this extension.
import * as vscode from "vscode";
import { findMatches, fuzzyMatches, type Glob, inSearch, type Position, textOf } from "./search";
import { READY_COMMAND, SCHEME, StoreError } from "../../src/store";
import { storeOverPort } from "../../src/store-bridge";
import { terminalsOverPort } from "../../src/terminal";

/** The terminal profile and the command in package.json. */
const TERMINAL_PROFILE = "appos.linux";
const NEW_TERMINAL_COMMAND = "workspaceFs.newLinuxTerminal";

const UNREAD =
  "Some letters of this file couldn't be read. They show as \uFFFD, and saving would lose them for good. Copy what you changed and revert the file. Then click the encoding in the status bar, choose Reopen with Encoding and pick the one the file was written in. A wrong one shows \uFFFD again, or other wrong letters.";

const marksIn = (text: string) => text.split("\uFFFD").length - 1;

/** The text of `data`; undefined where it isn't UTF-8. */
function inUtf8(data: Uint8Array): string | undefined {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(data);
  } catch {
    return undefined;
  }
}

/** How many U+FFFD a file really has in it, as UTF-8 or UTF-16: no other encoding can hold one. */
function marksKept(data: Uint8Array): number {
  const text = inUtf8(data);
  if (text !== undefined) return marksIn(text);
  let kept = 0;
  for (let i = 0; i + 1 < data.length; i += 2) if ((data[i]! === 0xff && data[i + 1]! === 0xfd) || (data[i]! === 0xfd && data[i + 1]! === 0xff)) kept++;
  return kept;
}

/**
 * Whether a save takes letters away that the editor couldn't read: it shows each as U+FFFD, and saves that, or a "?", in
 * its place. `unread`: how many the open file had as it was read. Undefined where nobody knows: it had changes that
 * weren't saved when this extension started, or a program writes it. Then every one that the file itself hasn't counts.
 */
function losesLetters(stored: Uint8Array, content: Uint8Array, document: vscode.TextDocument | undefined, unread: number | undefined): boolean {
  const saved = marksIn(inUtf8(content) ?? "");
  const shown = document ? marksIn(document.getText()) : saved;
  const kept = marksKept(stored);
  const isUtf8 = inUtf8(stored) !== undefined;
  if (!isUtf8 && saved > kept) return true;
  if (!shown) return false;
  if (unread !== undefined) return unread > 0 && unread !== kept;
  // In a file read as it was written, somebody may have typed one.
  return shown !== kept && !(isUtf8 && (document?.encoding ?? "utf8").startsWith("utf8"));
}

export function activate(context: vscode.ExtensionContext) {
  const changed = new vscode.EventEmitter<vscode.FileChangeEvent[]>();
  const fire = (type: vscode.FileChangeType, ...uris: vscode.Uri[]) => changed.fire(uris.map((uri) => ({ type, uri })));
  // The page gives every window this port, the Extension Development Host's too.
  const port = context.messagePassingProtocol;
  if (!port) throw new Error("workspace-fs has no port to the page.");
  // The terminal's Linux changes files on the page, which tells this provider so it can report them.
  const store = storeOverPort(port, (type, path) => fire(type, vscode.Uri.from({ scheme: SCHEME, path })));
  const terminals = terminalsOverPort(port);
  /** Runs a store call, with its errors as the FileSystemErrors the workbench understands. */
  const run = async <T>(uri: vscode.Uri, fn: (s: typeof store) => Promise<T>): Promise<T> => {
    try {
      return await fn(store);
    } catch (error) {
      if (!(error instanceof StoreError)) throw error;
      const at = error.path === uri.path ? uri : uri.with({ path: error.path });
      // A folder not empty has no factory of its own.
      throw error.code === "NotEmpty" ? new vscode.FileSystemError(`${at.path} is not empty.`) : vscode.FileSystemError[error.code](at);
    }
  };

  /** How many U+FFFD each open file had as it was read, before the person changed it (losesLetters). */
  const opened = new WeakMap<vscode.TextDocument, number>();
  const read = (document: vscode.TextDocument) => {
    if (document.uri.scheme === SCHEME && !document.isDirty) opened.set(document, marksIn(document.getText()));
  };
  vscode.workspace.textDocuments.forEach(read);
  context.subscriptions.push(
    vscode.workspace.onDidOpenTextDocument(read),
    // Reverted, or opened again in another encoding. What somebody types makes it dirty a moment after this event.
    vscode.workspace.onDidChangeTextDocument((e) => void setTimeout(() => read(e.document), 100)),
  );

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
      const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
      const stored = await run(uri, (s) =>
        s.call("readFile", uri.path).catch((e: unknown) => {
          if (e instanceof StoreError && e.code === "FileNotFound") return undefined;
          throw e;
        }),
      );
      if (stored && losesLetters(stored, content, document, document && opened.get(document))) throw new vscode.FileSystemError(UNREAD);
      const created = await run(uri, (s) => s.call("writeFile", uri.path, content, options));
      if (document) opened.set(document, marksKept(content));
      fire(created ? vscode.FileChangeType.Created : vscode.FileChangeType.Changed, uri);
    },
    delete: async (uri, options) => {
      await run(uri, (s) => s.call("remove", uri.path, { recursive: options.recursive }));
      fire(vscode.FileChangeType.Deleted, uri);
    },
    rename: async (from, to, options) => {
      await run(from, (s) => s.call("rename", from.path, to.path, options));
      fire(vscode.FileChangeType.Deleted, from);
      fire(vscode.FileChangeType.Created, to);
    },
  };
  // Search goes through every file under each folder searched (Quick Open by path only, never reading files), less
  // those its include and exclude globs leave out.
  const fileSearch: vscode.FileSearchProvider2 = {
    async provideFileSearchResults(pattern, options, token) {
      const found: vscode.Uri[] = [];
      for (const { folder, includes, excludes } of options.folderOptions) {
        for (const path of await run(folder, (s) => s.call("pathsUnder", folder.path))) {
          if (found.length >= options.maxResults || token.isCancellationRequested) return found;
          if (!inSearch(path, folder.path, includes, excludes as Glob[])) continue;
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
      // What ends a word is the person's setting, as in an open file.
      const wordSeparators = vscode.workspace.getConfiguration("editor").get<string>("wordSeparators") ?? "";
      for (const { folder, includes, excludes, encoding } of options.folderOptions) {
        for (const [path, entry] of await run(folder, (s) => s.call("filesUnder", folder.path))) {
          if (token.isCancellationRequested) return {};
          if (!inSearch(path, folder.path, includes, excludes as Glob[])) continue;
          const text = options.maxFileSize && entry.size > options.maxFileSize ? undefined : textOf(entry.data, encoding);
          if (text === undefined) continue;
          const uri = folder.with({ path });
          for (const m of findMatches(text, query, wordSeparators)) {
            if (++count > options.maxResults) return { limitHit: true };
            progress.report(new vscode.TextSearchMatch2(uri, [{ sourceRange: range(m.start, m.end), previewRange: range(m.previewStart, m.previewEnd) }], m.preview));
          }
        }
      }
      return { limitHit: false };
    },
  };

  // Linux: each terminal relays its keys, output, size and close to a shell on the page.
  const linux = (open: typeof terminals["open"]): vscode.ExtensionTerminalOptions => {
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
    store,
    terminals,
    vscode.window.registerTerminalProfileProvider(TERMINAL_PROFILE, { provideTerminalProfile: () => new vscode.TerminalProfile(linux(terminals.open)) }),
    // With no process host on the web the workbench never opens the default profile itself: its Ctrl+` only shows the
    // panel, and New Terminal asks which profile. This command (package.json binds those keys to it) opens Linux.
    vscode.commands.registerCommand(NEW_TERMINAL_COMMAND, () => vscode.window.createTerminal(linux(terminals.open)).show()),
    vscode.workspace.registerFileSystemProvider(SCHEME, provider, { isCaseSensitive: true }),
    vscode.workspace.registerFileSearchProvider2(SCHEME, fileSearch),
    vscode.workspace.registerTextSearchProvider2(SCHEME, textSearch),
    // After the provider: the page runs it to know files open as files, not as text it can't save.
    vscode.commands.registerCommand(READY_COMMAND, () => true),
  );
}
