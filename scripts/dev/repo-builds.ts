import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { join } from "node:path";

/** How long an app's first build from source may take: Code's is minutes. */
const REPO_BUILD_TIMEOUT_MS = 600_000;
const REPO = join(import.meta.dirname, "../..");
const REPO_APPS = join(REPO, "apps");

export function createRepoApps(REPO_SHOWN: ReadonlySet<string>, json: (res: ServerResponse, status: number, body: unknown) => void) {
  /** The repository apps running from source (`alto dev`), by folder: the process, the link it printed, what it last said. */
  const repoRuns = new Map<string, { child: ChildProcess; link?: string; said: string; exited: boolean; waiters: Set<() => void> }>();

  /** Those apps: each folder with a manifest, by name, with its icon as a data URL. */
  function repoApps() {
    return readdirSync(REPO_APPS)
      .filter((dir) => REPO_SHOWN.has(dir))
      .flatMap((dir) => {
        const manifest = join(REPO_APPS, dir, "manifest.json");
        if (!existsSync(manifest)) return [];
        const { name, description } = JSON.parse(readFileSync(manifest, "utf8")) as { name?: string; description?: string };
        const icon = join(REPO_APPS, dir, "public/icon.svg");
        return [{ dir, name: name ?? dir, description, icon: existsSync(icon) ? `data:image/svg+xml;base64,${readFileSync(icon).toString("base64")}` : undefined }];
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /**
   * Runs apps/<dir> from its source: `alto dev` on it, once, which builds it, serves it on this computer and builds it
   * again on every change to the folder. Answers the dev link it prints for this dev server (/dev/run#<port>.<key>),
   * once its first build is in, for the dashboard that asked to open it.
   */
  async function handleRepoApp(res: ServerResponse, dir: string, origin: string) {
    if (!REPO_SHOWN.has(dir) || !existsSync(join(REPO_APPS, dir, "manifest.json"))) return json(res, 404, { message: `No app at apps/${dir}.` });
    let run = repoRuns.get(dir);
    if (!run || run.exited) {
      const child = spawn(process.execPath, ["scripts/alto.mjs", "dev", `apps/${dir}`, "--json", "--url", origin], {
        cwd: REPO,
        stdio: ["ignore", "pipe", "pipe"],
        // The app's own build, as `pnpm alto dev` in a shell makes it: not this dev server's NODE_ENV, under which
        // its React is the development one and the page fails on the shell's shared React.
        env: { ...process.env, NODE_ENV: "production" },
      });
      const started: NonNullable<typeof run> = { child, said: "", exited: false, waiters: new Set() };
      run = started;
      repoRuns.set(dir, started);
      const wake = () => {
        for (const w of started.waiters) w();
      };
      let lines = "";
      // --json: one JSON line per event on stdout; {"link"} comes once the first build is in.
      child.stdout?.on("data", (chunk: Buffer) => {
        lines += chunk.toString("utf8");
        for (let at = lines.indexOf("\n"); at >= 0; at = lines.indexOf("\n")) {
          const line = lines.slice(0, at);
          lines = lines.slice(at + 1);
          try {
            const event = JSON.parse(line) as { link?: string };
            if (event.link) started.link = event.link;
          } catch {
            // Not one of its events.
          }
        }
        wake();
      });
      child.stderr?.on("data", (chunk: Buffer) => {
        started.said = (started.said + chunk.toString("utf8")).slice(-2000);
        wake();
      });
      child.once("exit", () => {
        started.exited = true;
        wake();
      });
    }
    const running = run;
    await new Promise<void>((resolve) => {
      const done = () => {
        if (!running.link && !running.exited) return;
        clearTimeout(timer);
        running.waiters.delete(done);
        resolve();
      };
      const timer = setTimeout(() => {
        running.waiters.delete(done);
        resolve();
      }, REPO_BUILD_TIMEOUT_MS);
      running.waiters.add(done);
      done();
    });
    if (running.link) return json(res, 200, { link: running.link });
    json(res, 422, { message: running.said.trim().split("\n").at(-1) ?? "The build didn't finish." });
  }
  /** Stops the apps running from source, with the dev server. */
  const stop = () => {
    for (const { child } of repoRuns.values()) child.kill();
  };

  return { repoApps, handleRepoApp, stop };
}
