// F5 for a web extension in the workspace (README, "Code"): a built-in extension that gives the workbench what
// desktop VS Code gets from js-debug and npm, which have no browser builds. It contributes the `extensionHost` debug
// type with an inline debug adapter that runs the workspace's extension in an Extension Development Host (a second
// workbench in a frame of the page, src/devhost.ts), and provides `npm: build` as a task that runs the build script in
// the browser (build.ts). A launch.json written for desktop VS Code works unchanged: Run Without Debugging, with the
// dev host's console in the Debug Console. A built-in extension (builtins.ts).
import * as vscode from "vscode";
import { DEV_HOST_CLOSE, DEV_HOST_EVENT, DEV_HOST_OPEN, DEV_HOST_SHOW, type DevHostEvent } from "./commands";
import { runBuild, type Workspace } from "./build";

/** The build task: "npm: build", as preLaunchTask names it. Its own type, as npm's is for shells only. */
const TASK_TYPE = "appos-npm"; // VS Code ids (a workspace's tasks.json names it): "appos" stays from before the Alto rename
/**
 * What an `extensionHost` session runs as. The workbench restarts `extensionHost` sessions by asking desktop's dev
 * host window to reload, over a channel the web workbench without a server doesn't have; a session of its own type
 * restarts as any other, with a `restart` request to this adapter.
 */
const DEV_HOST_TYPE = "appos-dev-host";
const DEV_PATH = "--extensionDevelopmentPath=";

interface LaunchConfig {
  args?: string[];
  envFile?: string;
}
interface Request {
  seq: number;
  command: string;
  arguments?: LaunchConfig & { arguments?: LaunchConfig };
}

export function activate(context: vscode.ExtensionContext) {
  let current: DevHostAdapter | undefined;
  let envFileNoted = false;
  const wasm = async () => {
    const response = await fetch(vscode.Uri.joinPath(context.extensionUri, "esbuild.wasm.gz").toString(true));
    if (!response.ok || !response.body) throw new Error(`esbuild's wasm didn't load (${response.status}).`);
    return WebAssembly.compile(await new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  };

  /** Copies the extension to develop where the dev host's workbench reads it, as a web extension, and opens it there. */
  async function launch(config: LaunchConfig, output: (text: string) => void) {
    if (config.envFile && !envFileNoted) {
      envFileNoted = true;
      output(`envFile (${config.envFile}) is ignored here: the extension runs in the browser, which has no process environment.`);
    }
    const source = developmentFolder(config);
    // The dev host lists its extensions before any extension runs, so before this app's file system for the
    // workspace (appos-device:) is up; the workbench's own user data store is readable then.
    const target = vscode.Uri.joinPath(context.globalStorageUri, "dev", source.path.split("/").pop()!);
    await vscode.workspace.fs.delete(target, { recursive: true, useTrash: false }).then(undefined, () => {});
    for (const [name] of await vscode.workspace.fs.readDirectory(source)) {
      if (name !== "node_modules") await vscode.workspace.fs.copy(vscode.Uri.joinPath(source, name), vscode.Uri.joinPath(target, name), { overwrite: true });
    }
    // Its `main` is its browser entry: built for the browser by the build task.
    const manifestUri = vscode.Uri.joinPath(target, "package.json");
    const manifest = JSON.parse(new TextDecoder().decode(await vscode.workspace.fs.readFile(manifestUri))) as { main?: string; browser?: string };
    manifest.browser ??= manifest.main;
    await vscode.workspace.fs.writeFile(manifestUri, new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
    await vscode.commands.executeCommand(DEV_HOST_OPEN, target.toString());
  }

  /** A debug session that runs the extension without debugging: launch and restart (re)open the dev host. */
  class DevHostAdapter implements vscode.DebugAdapter {
    private readonly sent = new vscode.EventEmitter<vscode.DebugProtocolMessage>();
    readonly onDidSendMessage = this.sent.event;
    private seq = 1;
    /** While it runs: the way back to the dev host, which covers the editor when it's in front. */
    private readonly item = Object.assign(vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left), {
      text: "$(window) Extension Development Host",
      tooltip: "Show the Extension Development Host",
      command: DEV_HOST_SHOW,
    });

    private send(message: Record<string, unknown>) {
      this.sent.fire({ seq: this.seq++, ...message });
    }
    private respond(request: Request, body?: unknown, error?: unknown) {
      this.send({ type: "response", request_seq: request.seq, command: request.command, success: !error, ...(error ? { message: error instanceof Error ? error.message : String(error) } : { body }) });
    }
    output(text: string, category = "console") {
      this.send({ type: "event", event: "output", body: { category, output: `${text}\n` } });
    }
    terminated() {
      this.item.hide();
      this.send({ type: "event", event: "terminated" });
    }

    async handleMessage(message: vscode.DebugProtocolMessage) {
      const request = message as Request;
      switch (request.command) {
        case "initialize":
          this.respond(request, { supportsRestartRequest: true, supportsTerminateRequest: true });
          return this.send({ type: "event", event: "initialized" });
        case "launch":
        case "restart":
          current = this;
          try {
            await launch(request.arguments?.arguments ?? request.arguments ?? {}, (text) => this.output(text));
            this.item.show();
            return this.respond(request);
          } catch (error) {
            return this.respond(request, undefined, error);
          }
        case "disconnect":
        case "terminate":
          if (current === this) {
            current = undefined;
            await vscode.commands.executeCommand(DEV_HOST_CLOSE);
          }
          this.respond(request);
          return this.terminated();
        case "threads":
          return this.respond(request, { threads: [] });
        case "setBreakpoints":
          return this.respond(request, { breakpoints: [] });
        default:
          return this.respond(request, {});
      }
    }
    dispose() {
      this.item.dispose();
      this.sent.dispose();
    }
  }

  context.subscriptions.push(
    vscode.debug.registerDebugConfigurationProvider("extensionHost", { resolveDebugConfiguration: (_folder, config) => ({ ...config, type: DEV_HOST_TYPE }) }),
    vscode.debug.registerDebugAdapterDescriptorFactory(DEV_HOST_TYPE, {
      createDebugAdapterDescriptor: () => new vscode.DebugAdapterInlineImplementation(new DevHostAdapter()),
    }),
    // The page reports the dev host's console and its closing (src/devhost.ts).
    vscode.commands.registerCommand(DEV_HOST_EVENT, (event: DevHostEvent) => {
      if (event.type === "output") return current?.output(event.text, event.level === "error" || event.level === "warn" ? "stderr" : "stdout");
      current?.terminated();
      current = undefined;
    }),
    vscode.tasks.registerTaskProvider(TASK_TYPE, {
      provideTasks: () => (vscode.workspace.workspaceFolders ?? []).map((folder) => buildTask(folder, wasm)),
      resolveTask: () => undefined,
    }),
  );
}

/** The folder in `--extensionDevelopmentPath=`: a workspace folder, as ${workspaceFolder} gives it, or a URI. */
function developmentFolder(config: LaunchConfig): vscode.Uri {
  const path = config.args?.find((arg) => arg.startsWith(DEV_PATH))?.slice(DEV_PATH.length);
  if (!path) throw new Error(`Add "${DEV_PATH}\${workspaceFolder}" to the launch configuration's args.`);
  const folder = vscode.workspace.workspaceFolders?.find(({ uri }) => [uri.fsPath, uri.path, uri.toString(), uri.toString(true)].includes(path));
  return folder?.uri ?? vscode.Uri.parse(path);
}

/** `npm: build` for a folder: build.ts on the folder, through the workspace file system. */
function buildTask(folder: vscode.WorkspaceFolder, wasm: () => Promise<WebAssembly.Module>): vscode.Task {
  const uri = (path: string) => vscode.Uri.joinPath(folder.uri, path);
  const workspace: Workspace = {
    root: folder.uri.path,
    async list(include) {
      const files: string[] = [];
      const walk = async (dir: string): Promise<void> => {
        const entries = await vscode.workspace.fs.readDirectory(uri(dir));
        await Promise.all(
          entries.map(([name, type]) => {
            const path = dir ? `${dir}/${name}` : name;
            if (type === vscode.FileType.Directory) return include(`${path}/`) ? walk(path) : undefined;
            if (include(path)) files.push(path);
          }),
        );
      };
      await walk("");
      return files;
    },
    read: (path) => Promise.resolve(vscode.workspace.fs.readFile(uri(path))).catch(() => undefined),
    write: (path, data) => Promise.resolve(vscode.workspace.fs.writeFile(uri(path), data)),
  };
  const execution = new vscode.CustomExecution(async () => {
    const written = new vscode.EventEmitter<string>();
    const closed = new vscode.EventEmitter<number>();
    const log = (text: string) => written.fire(`${text.replace(/\n/g, "\r\n")}\r\n`);
    let stopped = false;
    const run: Workspace = { ...workspace, write: (path, data) => (stopped ? Promise.reject(new Error("The build was stopped.")) : workspace.write(path, data)) };
    return {
      onDidWrite: written.event,
      onDidClose: closed.event,
      open() {
        runBuild(run, log, wasm).then(
          (ok) => stopped || closed.fire(ok ? 0 : 1),
          (error: unknown) => {
            if (stopped) return;
            log(`\x1b[31m${error instanceof Error ? error.message : String(error)}\x1b[0m`);
            closed.fire(1);
          },
        );
      },
      // Stopped (or restarted): a read still under way mustn't go on to write outputs or the stamp.
      close() {
        stopped = true;
      },
    };
  });
  const task = new vscode.Task({ type: TASK_TYPE, script: "build" }, folder, "build", "npm", execution);
  task.group = vscode.TaskGroup.Build;
  task.detail = "The build script, run in the browser";
  return task;
}
