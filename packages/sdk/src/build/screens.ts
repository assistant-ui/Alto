// A build knows how its pages get their URLs. From there on every build writes the same screens.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, posix } from "node:path";
import { manifestInfo, namedScreen, screenConflict, MAX_SCREENS, MAX_SCREEN_CALLS, validScreenCalls, screenPathError, type AppScreen } from "../../../app-bundle/src/swbn/manifest.ts";
import { actionsFor, screenTypes, screenActions, type ScreenRequest } from "../../../protocol/src/screen-types.ts";
import type { Schema } from "../../../protocol/src/standard-schema.ts";

type ScreenSchema = Schema & {
  readonly "~standard": { readonly jsonSchema: { input(options: { target: "draft-2020-12" }): Record<string, unknown> } };
};

export type Screen<Page = { path: string }> = Page & { title?: string; calls?: readonly string[] } & (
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

function checkCalls(path: string, calls: unknown) {
  if (calls === undefined) return;
  if (!validScreenCalls(calls)) throw new Error(`Screen ${path}: calls must list at most ${MAX_SCREEN_CALLS} plain LiveWorker method names (a letter followed by up to 63 letters, digits or underscores, excluding reserved names).`);
  return calls;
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
  for (const { path, input, output, type, action, title, calls: declared } of entries) {
    const wrong = screenPathError(path);
    if (wrong) throw new Error(`Screen ${JSON.stringify(path)}: ${wrong}`);
    if (paths.has(path)) throw new Error(`Two screens have the same path: ${path}.`);
    paths.add(path);
    const name = posix.basename(path, ".html") || "index";
    const label = title ?? name[0]!.toUpperCase() + name.slice(1);
    if (typeof label !== "string" || !label.trim()) throw new Error(`Screen ${path}: title must be a nonempty string.`);
    const calls = checkCalls(path, declared);
    const page = { path, title: label.trim().slice(0, 64), ...(calls && { calls }) };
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
      checkCalls(screen?.path, screen?.calls);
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

/** Check the exported classes in the finished module without running the app. Leave dynamic classes to the runtime. */
export async function checkScreenMethods(dir: string, manifestFile: string) {
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  const screens = manifest.alto?.screens;
  if (!Array.isArray(screens)) return;
  const calls = screens.flatMap(s => (checkCalls(s?.path, s?.calls) ?? []).map(name => ({ path: s.path, name })));
  if (!calls.length) return;
  const { backend, backendError } = manifestInfo(manifest);
  if (backendError) throw new Error(backendError);
  if (!backend) throw new Error(`Screen ${calls[0]!.path} lists "${calls[0]!.name}" in calls but this app declares no LiveWorker.`);
  const { main, classes: names } = backend;
  const { parseSync } = await import("vite");
  const { program, errors } = parseSync(main, readFileSync(join(dir, main), "utf8"));
  if (errors.length) return;
  const classes = new Map<string, string[]>();
  const aliases = new Map<string, string>();
  const bases = new Set<string>();
  for (const node of program.body) {
    if (node.type === "ImportDeclaration" && node.source.value === "cloudflare:workers") {
      for (const s of node.specifiers) if (s.type === "ImportSpecifier" && s.imported.type === "Identifier" && s.imported.name === "DurableObject") bases.add(s.local.name);
    }
    if (node.type === "ExportNamedDeclaration") {
      for (const s of node.specifiers) if (s.exported.type === "Identifier" && s.local.type === "Identifier") aliases.set(s.exported.name, s.local.name);
    }
    const decl = node.type === "ExportNamedDeclaration" ? node.declaration : node;
    const items = decl?.type === "VariableDeclaration" ? decl.declarations : decl?.type === "ClassDeclaration" ? [{ id: decl.id, init: decl }] : [];
    for (const { id, init } of items) {
      if (id?.type !== "Identifier" || (init?.type !== "ClassDeclaration" && init?.type !== "ClassExpression")) continue;
      if (init.superClass && (init.superClass.type !== "Identifier" || !bases.has(init.superClass.name))) continue;
      const methods: string[] = [];
      for (const m of init.body.body) {
        if (m.type !== "MethodDefinition" || m.static || m.kind !== "method" || m.key.type === "PrivateIdentifier") continue;
        if (!m.computed && m.key.type === "Identifier") methods.push(m.key.name);
        else if (m.key.type === "Literal" && typeof m.key.value === "string") methods.push(m.key.value);
        else return;
      }
      classes.set(id.name, methods);
    }
  }
  for (const { name, path } of calls) {
    if (names.every(n => classes.get(aliases.get(n) ?? n)?.includes(name) === false)) {
      throw new Error(`Screen ${path}: no LiveWorker method "${name}" in ${names.join(", ")}. Check calls.`);
    }
  }
}
