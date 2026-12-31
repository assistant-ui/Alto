// A build knows how its pages get their URLs. From there on every build writes the same screens.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { MAX_SCREENS, screenPathError, validScreenKind, type AppScreen } from "../../../app-bundle/src/swbn/manifest.ts";
import type { Schema } from "../../../protocol/src/standard-schema.ts";

type ScreenSchema = Schema & {
  readonly "~standard": { readonly jsonSchema: { input(options: { target: "draft-2020-12" }): Record<string, unknown> } };
};

export type Screen<Page = { path: string }> = Page & {
  input: ScreenSchema;
  output?: ScreenSchema;
  kind?: string;
  title?: string;
};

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

function answerKind(path: string, kind?: string) {
  if (kind === undefined) return;
  const answer = `${kind}-answer`;
  if (!validScreenKind(answer)) throw new Error(`Screen ${path}: "${answer}" exceeds 64 characters after the slash. Leave room for "-answer".`);
  return answer;
}

function checkCount(count: number) {
  if (count > MAX_SCREENS) throw new Error(`alto.screens allows at most ${MAX_SCREENS} screens, including any in the manifest. Found ${count}.`);
}

/** Read the config once. Dev serves the same manifest entries and schema files that a build writes. */
export function prepareScreens(entries: readonly Screen[]) {
  checkCount(entries.length);
  const paths = new Set<string>();
  const files = new Map<string, string>();
  const screens = entries.map(({ path, input, output, kind, title }, i): AppScreen => {
    const wrong = screenPathError(path);
    if (wrong) throw new Error(`Screen ${JSON.stringify(path)}: ${wrong}`);
    if (paths.has(path)) throw new Error(`Two screens have the same path: ${path}.`);
    paths.add(path);
    if (kind !== undefined && !validScreenKind(kind)) throw new Error(`Screen ${path}: "${kind}" must be a lowercase host name, a slash and 1 to 64 lowercase letters, digits or hyphens.`);
    const name = posix.basename(path, ".html") || "index";
    const label = title ?? name[0]!.toUpperCase() + name.slice(1);
    if (typeof label !== "string" || !label.trim()) throw new Error(`Screen ${path}: title must be a nonempty string.`);
    const part = (side: string, value: ScreenSchema, kind?: string) => {
      const schema = `_alto/screens/${i + 1}-${side}.json`;
      files.set(schema, schemaText(path, side, value));
      return kind === undefined ? { schema } : { kind, schema };
    };
    const screen: AppScreen = { path, title: label.trim().slice(0, 64), opens: part("input", input, kind) };
    if (output !== undefined) screen.gives = part("output", output, answerKind(path, kind));
    return screen;
  });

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
    return JSON.stringify(manifest);
  }

  function write(dir: string, manifestFile: string) {
    const manifest = merge(readFileSync(manifestFile, "utf8"));
    mkdirSync(join(dir, "_alto/screens"), { recursive: true });
    for (const [name, text] of files) {
      const file = join(dir, name);
      if (existsSync(file)) throw new Error(`The build already has ${name}, where a screen's schema would go.`);
      writeFileSync(file, text);
    }
    writeFileSync(manifestFile, manifest);
  }
  return { files, merge, write };
}
