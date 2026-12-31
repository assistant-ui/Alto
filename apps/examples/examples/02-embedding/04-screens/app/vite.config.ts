import { alto } from "@alto-os/sdk/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { screens } from "./screens.ts";

const options = { manifest: true, screens };

export default defineConfig({
  plugins: [react(), tailwindcss(), alto(options)],
  // Keep the entries explicit for versions of the plugin that predate screens.
  build: { rolldownOptions: { input: ["index.html", ...screens.map(({ html }) => html)] } },
});
