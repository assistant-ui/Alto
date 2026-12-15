// Runs bench.ts (TypeScript, the app's own modules) through Vite's module runner.
import { runnerImport } from "vite";

const { module: bench } = await runnerImport(new URL("./bench.ts", import.meta.url).pathname, { configFile: false, logLevel: "error" });
await bench.default(process.argv.slice(2));
