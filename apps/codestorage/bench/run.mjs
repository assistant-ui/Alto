// Runs bench.ts (TypeScript, the app's own modules) through Vite's module runner. Modules an older
// checkout may not have are loaded here, each on its own, since the runner is closed once bench.ts is in.
import { existsSync } from "node:fs";
import { runnerImport } from "vite";

const load = async (path) => {
  const file = new URL(path, import.meta.url).pathname;
  return existsSync(file) ? (await runnerImport(file, { configFile: false, logLevel: "error" })).module : undefined;
};
const bench = await load("./bench.ts");
await bench.default(process.argv.slice(2), { answers: await load("../backend/answers.ts"), batch: await load("../src/batch.ts"), objects: await load("../backend/objects.ts") });
