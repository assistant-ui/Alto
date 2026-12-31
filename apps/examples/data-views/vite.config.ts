import { globSync } from "node:fs";
import { resolve } from "node:path";
import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [alto(), {
    name: "example-pages",
    config({ root = "." }) {
      const input = globSync("*.html", { cwd: root }).map(file => resolve(root, file));
      return { build: { rolldownOptions: { input } } };
    },
  }],
});
