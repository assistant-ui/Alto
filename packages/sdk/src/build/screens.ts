// A build knows how its pages get their URLs. From there on every build writes the same screens.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { namedScreen, screenConflict, MAX_SCREENS, screenPathError, type AppScreen } from "../../../app-bundle/src/swbn/manifest.ts";
import { actionsFor, screenTypes, screenActions, type ScreenRequest } from "../../../protocol/src/screen-types.ts";
import type { Schema } from "../../../protocol/src/standard-schema.ts";

type ScreenSchema = Schema & {
  readonly "~standard": { readonly jsonSchema: { input(options: { target: "draft-2020-12" }): Record<string, unknown> } };
};

export type Screen<Page = { path: string }> = Page & { title?: string } & (
  | (ScreenRequest & { input?: never; output?: never })
  | { input: ScreenSchema; output?: ScreenSchema; type?: never; action?: never }
);

const typeNames = Object.keys(screenTypes).join(", ");

function schemaText(path: string, part: string, schema: ScreenSchema): string {
  try {
    const standard = schema?.["~standard"];
    if (typeof standard?.validate !== "function" || !standard.jsonSchema?.input) throw new Error("Missing Standard Schema or JSON Schema converter.");
    const json = standard.jsonSchema.input({ target: "draft-2020-12" });
    if (!json || typeof json !== "object" || Array.isArray(json)) throw new Error("No JSON Schema returned.");
    return JSON.stringify(json);
  } catch (error) {
    throw new Error(`Screen ${path}: ${part} needs a Standard Schema that provides JSON Schema for draft-2020-12 (such as Zod 4). ${error instanceof Error ? error.message : error}`);
  }
}

function checkCount(count: number) {
  if (count > MAX_SCREENS) throw new Error(`alto.screens allows at most ${MAX_SCREENS} screens, including any in the manifest. Found ${count}.`);
}

/** Read the config once. Dev serves the same manifest entries and schema files that a build writes. */
export function prepareScreens(entries: readonly Screen[]) {
  checkCount(entries.length);
  const paths = new Set<string>();
  const files = new Map<string, string>();
  const screens: AppScreen[] = [];
  for (const { path, input, output, type, action, title } of entries) {
    const wrong = screenPathError(path);
    if (wrong) throw new Error(`Screen ${JSON.stringify(path)}: ${wrong}`);
    if (paths.has(path)) throw new Error(`Two screens have the same path: ${path}.`);
    paths.add(path);
    const name = posix.basename(path, ".html") || "index";
    const label = title ?? name[0]!.toUpperCase() + name.slice(1);
    if (typeof label !== "string" || !label.trim()) throw new Error(`Screen ${path}: title must be a nonempty string.`);
    const page = { path, title: label.trim().slice(0, 64) };
    if (type !== undefined && input === undefined && output === undefined) {
      const named = namedScreen(type, action);
      if (!named) {
        if (!Object.hasOwn(screenTypes, type)) throw new Error(`Screen ${path}: unknown type "${type}". Choose ${typeNames}.`);
        throw new Error(`Screen ${path}: ${type} cannot use action "${action}". Choose ${actionsFor(type).join(", ")}.`);
      }
      screens.push({ ...page, ...named });
    } else if (input !== undefined && type === undefined && action === undefined) {
      const part = (side: string, value: ScreenSchema) => {
        const file = `_alto/screens/${screens.length + 1}-${side}.json`;
        files.set(file, schemaText(path, side, value));
        return file;
      };
      screens.push({ ...page, input: part("input", input), ...(output !== undefined && { output: part("output", output) }) });
    } else {
      throw new Error(`Screen ${path}: choose either type (${typeNames}) with optional action (${screenActions.join(", ")}), or input with optional output.`);
    }
  }

  function merge(source: string) {
    const manifest = JSON.parse(source);
    const alto = (manifest.alto ??= {});
    const own = alto.screens ?? [];
    if (!Array.isArray(own)) throw new Error("alto.screens in the manifest must be an array.");
    for (const screen of own) {
      if (paths.has(screen?.path)) throw new Error(`Screen ${screen.path} is declared both in the manifest and in the config.`);
    }
    checkCount(own.length + screens.length);
    alto.screens = [...own, ...screens];
    const conflict = screenConflict(alto.screens);
    if (conflict) throw new Error(conflict);
    return JSON.stringify(manifest);
  }

  function write(dir: string, manifestFile: string) {
    const manifest = merge(readFileSync(manifestFile, "utf8"));
    if (files.size) mkdirSync(join(dir, "_alto/screens"), { recursive: true });
    for (const [name, text] of files) {
      const file = join(dir, name);
      if (existsSync(file)) throw new Error(`The build already has ${name}, where a screen's schema would go.`);
      writeFileSync(file, text);
    }
    writeFileSync(manifestFile, manifest);
  }
  return { files, merge, write };
}
