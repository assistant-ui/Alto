// Frame's unit tests (tests/unit/frame, which `pnpm test` runs too) with coverage of the code they reach: the document
// model, the editor state, the storage, a shared file's sync and its LiveWorker (backend/). The canvas, panels and
// SharedFile.tsx are the e2e suites' (tests/e2e/frame.spec.ts, tests/cloud/frame-ui.spec.ts). The thresholds sit just
// under the measured numbers: `pnpm frame:coverage`.
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: `${import.meta.dirname}/../..`,
  test: {
    include: ["tests/unit/frame/**/*.test.ts"],
    coverage: {
      provider: "v8",
      include: ["apps/frame/src/model/**", "apps/frame/src/state/**", "apps/frame/src/storage.ts", "apps/frame/src/sync.ts", "apps/frame/backend/src/**"],
      exclude: ["apps/frame/src/model/types.ts", "apps/frame/src/model/index.ts"],
      reporter: ["text"],
      thresholds: { statements: 98.5, branches: 98, functions: 97, lines: 99 },
    },
  },
});
