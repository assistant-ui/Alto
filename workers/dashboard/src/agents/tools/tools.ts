import { listApps } from "../../apps/records/store";
import { sourceLabel } from "../../apps/records/model";
import { askToInstallFrom } from "../../apps/install/install-question";
import { createLiveFile } from "../../files/livefile/create";
import { liveFilesOf } from "../../files/livefile/records";
import type { Template } from "../../developer/dev-apps";
import { listDevApps, promotedApp } from "../../developer/dev-store";
import { getLogs } from "../../runtime/sandbox/logs";
import { isDraftId } from "../../shell/tabs/tab-ids";
import { TOOL_DEFS, type ToolDef } from "./tool-defs";
import { ShellError } from "../../platform/telemetry/shell-error";
import { installFromUrl } from "../../apps/install/install-hosted";
import { appStillHere, installBundle, replaceBundle } from "../../apps/install/install-bundle";
import { fromTable } from "alto-ui/from-table";
import { misfit } from "alto-ui/tool-input";

const devApps = () => import("../../developer/dev-apps");

/** What the tools need from the page around them. */
interface ToolHost {
  /** Client-side navigation within Alto, e.g. "/dev/<id>". */
  navigate: (path: string) => void;
  /** Ids of apps currently running in this tab (for log hints). */
  runningApps?: () => string[];
}

type ToolArgs = Record<string, unknown>;
export type ToolImpl = (args: ToolArgs) => Promise<unknown>;

class ToolError extends ShellError {}

function str(args: ToolArgs, key: string): string {
  const v = args[key];
  if (typeof v !== "string" || v === "") throw new ToolError(`${key} must be a non-empty string`);
  return v;
}

function optNum(args: ToolArgs, key: string): number | undefined {
  const v = args[key];
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ToolError(`${key} must be a number`);
  return v;
}

/** The tools, each held to its schema (tool-defs.ts) before it runs. */
export function createTools(host: ToolHost): Record<string, ToolImpl> {
  const impls = implsOf(host);
  return Object.fromEntries(
    TOOL_DEFS.map(({ name, inputSchema }) => [
      name,
      async (args) => {
        const wrong = misfit(inputSchema, args);
        if (wrong) throw new ToolError(wrong);
        return impls[name]!(args);
      },
    ]),
  );
}

function implsOf(host: ToolHost): Record<string, ToolImpl> {
  return {
    async list_apps() {
      const [apps, dev] = await Promise.all([listApps(), listDevApps()]);
      const installed = new Set(apps.map((a) => a.id));
      return {
        installed: apps.map((a) => ({
          id: a.id,
          name: a.name,
          source: sourceLabel(a),
          size: a.size,
        })),
        dev: dev.map((d) => ({
          id: d.id,
          name: d.name,
          files: d.fileCount,
          updatedAt: new Date(d.updatedAt).toISOString(),
          promotedAppId: promotedApp(d, installed),
        })),
      };
    },

    async create_dev_app(args) {
      const template = (args.template ?? "html") as Template;
      if (!["html", "react", "empty"].includes(template)) {
        throw new ToolError('template must be "html", "react" or "empty"');
      }
      const { createDevApp } = await devApps();
      const app = await createDevApp(str(args, "name"), template);
      return {
        id: app.id,
        name: app.name,
        files: Object.keys(app.files).sort(),
        viewer: `/dev/${app.id}`,
      };
    },

    async write_file(args) {
      const { writeFile } = await devApps();
      const result = await writeFile(str(args, "appId"), str(args, "path"), args.content as string, undefined);
      return { ok: true, ...result };
    },

    async read_file(args) {
      const { readFile } = await devApps();
      const path = str(args, "path");
      return { path, content: await readFile(str(args, "appId"), path) };
    },

    async list_files(args) {
      const { listFiles } = await devApps();
      return { files: await listFiles(str(args, "appId")) };
    },

    async delete_file(args) {
      const { deleteFile } = await devApps();
      await deleteFile(str(args, "appId"), str(args, "path"));
      return { ok: true };
    },

    async open_app(args) {
      const id = str(args, "appId");
      if (isDraftId(id)) {
        const { getDevApp } = await devApps();
        if (!(await getDevApp(id))) throw new ToolError(`No dev app with id ${id}`);
        host.navigate(`/dev/${id}`);
      } else {
        const app = (await listApps()).find((a) => a.id === id);
        if (!app) throw new ToolError(`No installed app with id ${id}`);
        // Its most recent file, or a new one if it has none.
        const liveFile = (await liveFilesOf(id))[0] ?? (await createLiveFile(app, { from: "new" }));
        host.navigate(`/apps/${liveFile.id}`);
      }
      return { ok: true, opened: id };
    },

    async get_app_logs(args) {
      const id = str(args, "appId");
      const logs = getLogs(id, { since: optNum(args, "since"), limit: optNum(args, "limit") });
      const running = host.runningApps?.().includes(id);
      return {
        running: running ?? undefined,
        logs,
        ...(logs.length === 0 && running === false
          ? { hint: "The app is not open in this tab. Call open_app first; logs start then." }
          : {}),
      };
    },

    async promote_dev_app(args) {
      return promoteDevApp(str(args, "appId"));
    },

    async install_app_from_url(args) {
      // An agent may be acting on text someone else wrote: the person says yes first, as for an install link.
      const url = str(args, "url");
      const answer = await askToInstallFrom(url, "agent");
      if (answer === "refused") throw new ToolError("Refused: Alto installs only from an https URL (or http on localhost). Nobody was asked.");
      if (answer === "no") throw new ToolError("Declined: the person said no to installing from this URL.");
      const app = await installFromUrl(url);
      return { installedAppId: app.id, name: app.name, size: app.size };
    },
  };
}

/**
 * Puts a dev app on the home screen: installs its release build, or updates the app it was promoted to before. The Dev
 * page's Promote and the promote_dev_app tool.
 */
export function promoteDevApp(id: string): Promise<{ installedAppId: string; name: string; size: number; updated: boolean }> {
  // One promotion of a dev app at a time, across tabs: a second first promotion then updates the app the first made.
  const run = () => promoteOnce(id);
  return navigator.locks ? navigator.locks.request(`alto-dev-promote:${id}`, run) : run();
}

async function promoteOnce(id: string) {
  const { getDevApp, promotionBundle, updateDevApp } = await devApps();
  const dev = await getDevApp(id);
  if (!dev) throw new ToolError(`No dev app with id ${id}`);
  const bytes = await promotionBundle(dev);
  const bundle = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const source = { kind: "dev", value: dev.name } as const;
  const promoted = promotedApp(dev, new Set((await listApps()).map((a) => a.id)));
  // The app it was promoted to, unless Home's Remove took it meanwhile: then it is installed afresh.
  const here = promoted ? await appStillHere(promoted) : undefined;
  const updated = !!here;
  const app = here ? await replaceBundle(here.id, bundle, source) : await installBundle(bundle, source);
  if (dev.promotedAppId !== app.id) await updateDevApp(dev.id, { promotedAppId: app.id });
  return { installedAppId: app.id, name: app.name, size: app.size, updated };
}

/** Tool defs paired with the implementations createTools made, in TOOL_DEFS order. */
export function toolList(impls: Record<string, ToolImpl>): (ToolDef & { execute: ToolImpl })[] {
  return TOOL_DEFS.map((def) => ({ ...def, execute: impls[def.name] }));
}

/** Runs a tool by name; errors come back as `{ error }` for agents. */
export async function callTool(
  impls: Record<string, ToolImpl>,
  name: string,
  args: unknown,
): Promise<{ ok: true; result: unknown } | { ok: false; error: string }> {
  const impl = fromTable(impls, name);
  if (!impl) return { ok: false, error: `Unknown tool ${name}` };
  try {
    const input = args && typeof args === "object" ? (args as ToolArgs) : {};
    return { ok: true, result: await impl(input) };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
