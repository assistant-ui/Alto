// What the Next adapter reads of next.config, to warn about: the
// transforms the server bundle doesn't apply, and the values Next writes into
// compiled code. Internal to @alto-os/sdk: no entry of package.json's exports
// re-exports this module, so its names aren't public API.

/** The parts of next.config the adapter reads. */
export interface NextConfig {
  pageExtensions?: string[];
  output?: string;
  cacheComponents?: boolean;
  turbopack?: { rules?: Record<string, unknown>; resolveAlias?: Record<string, unknown> };
  webpack?: ((config: unknown, context: unknown) => unknown) | null;
  env?: Record<string, string | undefined>;
  experimental?: { swcPlugins?: [string, unknown][]; authInterrupts?: boolean };
  compiler?: Record<string, unknown>;
  basePath?: string;
  redirects?: unknown;
  rewrites?: unknown;
  headers?: unknown;
}

/** Loaders the server bundle mirrors with its own esbuild plugin. */
const MIRRORED_LOADERS = new Set(["@assistant-ui/next/loader"]);

/** A loader entry's name: a string, or `{ loader, options }`. */
function loaderName(use: unknown): string | undefined {
  if (typeof use === "string") return use;
  const loader = (use as { loader?: unknown } | null)?.loader;
  return typeof loader === "string" ? loader : undefined;
}

/** The loaders one Turbopack rule runs: a loader list, a `{ loaders }` item, or a list of items. */
function turbopackLoaders(rule: unknown): string[] {
  if (Array.isArray(rule)) return rule.flatMap((r) => (r && typeof r === "object" && "loaders" in r ? turbopackLoaders(r) : (loaderName(r) ?? [])));
  const loaders = (rule as { loaders?: unknown[] } | null)?.loaders;
  return Array.isArray(loaders) ? loaders.flatMap((l) => loaderName(l) ?? []) : [];
}

interface WebpackRule {
  test?: unknown;
  loader?: unknown;
  use?: unknown;
  oneOf?: WebpackRule[];
  rules?: WebpackRule[];
}

/** Each webpack rule's loaders, by its test (a nested rule's own, or its parent's). A `use` function is "a use function". */
function webpackLoaders(rules: WebpackRule[], parentTest = "for every module"): { test: string; loaders: string[] }[] {
  return rules.flatMap((rule) => {
    if (!rule || typeof rule !== "object") return [];
    const test = rule.test === undefined ? parentTest : String(rule.test);
    const use = [rule.loader, ...(Array.isArray(rule.use) ? rule.use : [rule.use])].flatMap((u) => (typeof u === "function" ? "a use function" : (loaderName(u) ?? [])));
    const nested = webpackLoaders([...(rule.oneOf ?? []), ...(rule.rules ?? [])], test);
    return use.length ? [{ test, loaders: use }, ...nested] : nested;
  });
}

/** The fields webpack's own DefinePlugin and EnvironmentPlugin keep their options in. */
function pluginFields(name: string, args: unknown[]): object {
  if (name === "DefinePlugin") return { definitions: args[0] };
  if (name !== "EnvironmentPlugin") return {};
  const [first] = args;
  if (args.length === 1 && Array.isArray(first)) return { keys: first, defaultValues: {} };
  if (args.length === 1 && first && typeof first === "object") return { keys: Object.keys(first), defaultValues: first };
  return { keys: args, defaultValues: {} };
}

/** What webpack's DefinePlugin.runtimeValue() makes: a value webpack computes as it builds. */
class RuntimeValue {}

/**
 * Stands in for `context.webpack` (Next's webpack) when webpack() is read
 * here: any class read from it (`new webpack.DefinePlugin(...)`) makes an
 * object of that class's name, so the plugin is reported by name. A
 * DefinePlugin or EnvironmentPlugin keeps its options as webpack's own does,
 * and `DefinePlugin.runtimeValue()` makes a RuntimeValue.
 */
function webpackStandIn(name = "webpack"): unknown {
  return new Proxy(function () {}, {
    get: (_, key) => (typeof key === "string" ? webpackStandIn(key) : undefined),
    construct: (_, args) => Object.assign(new { [name]: class {} }[name](), pluginFields(name, args)),
    apply: () => (name === "runtimeValue" ? new RuntimeValue() : undefined),
  });
}

const emptyWebpackConfig = () => ({
  module: { rules: [] as WebpackRule[] },
  plugins: [] as unknown[],
  resolve: { alias: {} as Record<string, unknown> | { name: string }[], fallback: {}, extensions: [] },
  externals: [],
  optimization: {},
  output: {},
  experiments: {},
});

/** What next.config's webpack() makes of an empty config for the server or the client compiler. Throws what webpack() throws. */
function readWebpack(config: NextConfig, projectDir: string, isServer: boolean): Partial<ReturnType<typeof emptyWebpackConfig>> {
  const empty = emptyWebpackConfig();
  const context = { isServer, dev: false, nextRuntime: isServer ? "nodejs" : undefined, dir: projectDir, buildId: "alto", config, defaultLoaders: {}, webpack: webpackStandIn() };
  return (config.webpack?.(empty, context) ?? empty) as Partial<typeof empty>;
}

/** A webpack plugin's class or function name. */
function pluginName(plugin: unknown): string {
  const name = (typeof plugin === "function" ? plugin : (plugin as object | null)?.constructor)?.name;
  return name && name !== "Object" ? name : "(unnamed)";
}

/**
 * What next.config adds to a build that the server bundle doesn't apply, one
 * line each: route handlers are bundled from source with esbuild, so a
 * transform the app relies on would otherwise be dropped without a word.
 * Either bundler: experimental.swcPlugins and compiler transforms. A Turbopack
 * build: turbopack.rules and turbopack.resolveAlias. A webpack build: the
 * rules, aliases and plugins its `webpack()` adds, read by calling it on an
 * empty config, or one line for the whole webpack() when that throws.
 */
export function skippedTransforms(config: NextConfig, projectDir: string): string[] {
  const turbopack = !!process.env.TURBOPACK;
  const skipped = (loaders: string[]) => loaders.filter((l) => !MIRRORED_LOADERS.has(l));
  const isSet = (v: unknown) => !!v && !(typeof v === "object" && Object.keys(v).length === 0);
  const found = [
    ...(config.experimental?.swcPlugins ?? []).map(([name]) => `experimental.swcPlugins "${name}"`),
    // runAfterProductionCompile is a hook after the build, not a transform.
    ...Object.entries(config.compiler ?? {}).flatMap(([key, value]) => (key !== "runAfterProductionCompile" && isSet(value) ? [`compiler.${key}`] : [])),
  ];
  if (turbopack) {
    for (const [glob, rule] of Object.entries(config.turbopack?.rules ?? {})) {
      const loaders = skipped(turbopackLoaders(rule));
      if (loaders.length) found.push(`turbopack.rules "${glob}" (${loaders.join(", ")})`);
    }
    for (const key of Object.keys(config.turbopack?.resolveAlias ?? {})) found.push(`turbopack.resolveAlias "${key}"`);
    return found;
  }
  if (typeof config.webpack !== "function") return found;
  let read: ReturnType<typeof readWebpack>;
  try {
    read = readWebpack(config, projectDir, true);
  } catch (e) {
    return [...found, `webpack() (it couldn't be read here: ${e instanceof Error ? e.message : String(e)})`];
  }
  for (const { test, loaders } of webpackLoaders(read.module?.rules ?? [])) {
    const left = skipped(loaders);
    if (left.length) found.push(`webpack() rule ${test} (${left.join(", ")})`);
  }
  const alias = read.resolve?.alias ?? {};
  for (const key of Array.isArray(alias) ? alias.map((a) => a.name) : Object.keys(alias)) found.push(`webpack() resolve.alias "${key}"`);
  for (const plugin of read.plugins ?? []) found.push(`webpack() plugin ${pluginName(plugin)}`);
  return found;
}

/**
 * The code text DefinePlugin definitions write in, by key, as webpack walks
 * them: an object or array defines each of its keys, and anything else is
 * code as webpack prints it. A runtimeValue's key maps to undefined: its
 * code is made as webpack builds.
 */
function definedCode(definitions: unknown, prefix = ""): [string, string | undefined][] {
  return Object.entries(definitions && typeof definitions === "object" ? definitions : {}).flatMap(([k, code]): [string, string | undefined][] => {
    if (pluginName(code) === "RuntimeValue") return [[prefix + k, undefined]];
    if (code && typeof code === "object" && !(code instanceof RegExp)) return definedCode(code, `${prefix}${k}.`);
    return [[prefix + k, String(code)]];
  });
}

/**
 * What next.config has Next write into compiled code, client code included,
 * by the name a warning gives each. `values`: compiler.define's and
 * compiler.defineServer's string values, which Next JSON-encodes, and in a
 * webpack build, what an EnvironmentPlugin that webpack() adds for either
 * compiler defines. `code`: the code text each key of such a DefinePlugin
 * writes in, as written (`JSON.stringify(value)`, `"'" + value + "'"`).
 * `unread`: a warning for each part that couldn't be read here, a webpack()
 * that throws or a DefinePlugin runtimeValue.
 */
export function definedValues(config: NextConfig, projectDir: string): { values: [string, string][]; code: [string, string][]; unread: string[] } {
  const turbopack = !!process.env.TURBOPACK;
  const found = new Map<string, string>();
  const code = new Map<string, string>();
  const unread = new Set<string>();
  for (const option of ["define", "defineServer"]) {
    for (const [key, value] of Object.entries((config.compiler?.[option] ?? {}) as Record<string, unknown>)) {
      if (typeof value === "string" && value) found.set(`compiler.${option} "${key}"`, value);
    }
  }
  if (turbopack || typeof config.webpack !== "function") return { values: [...found], code: [], unread: [] };
  for (const isServer of [false, true]) {
    let plugins: unknown[];
    try {
      plugins = readWebpack(config, projectDir, isServer).plugins ?? [];
    } catch (e) {
      unread.add(`next.config's webpack() couldn't be read here (${e instanceof Error ? e.message : String(e)}): a value a DefinePlugin or EnvironmentPlugin in it writes into client code isn't named if it is public.`);
      continue;
    }
    for (const plugin of plugins) {
      const name = pluginName(plugin);
      if (name === "DefinePlugin") {
        for (const [key, text] of definedCode((plugin as { definitions?: unknown }).definitions)) {
          const what = `webpack() DefinePlugin "${key}"`;
          if (text === undefined) unread.add(`next.config's ${what} is a runtimeValue, which can't be read here: the value it writes into client code isn't named if it is public.`);
          else code.set(what, text);
        }
      } else if (name === "EnvironmentPlugin") {
        const { keys, defaultValues } = plugin as { keys?: unknown; defaultValues?: Record<string, unknown> };
        for (const key of Array.isArray(keys) ? keys.filter((k): k is string => typeof k === "string") : []) {
          const value = process.env[key] ?? defaultValues?.[key];
          if (typeof value === "string" && value) found.set(`webpack() EnvironmentPlugin "${key}"`, value);
        }
      }
    }
  }
  return { values: [...found], code: [...code], unread: [...unread] };
}
