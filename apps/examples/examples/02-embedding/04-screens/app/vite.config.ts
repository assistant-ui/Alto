import { alto } from "@alto-os/sdk/vite";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { views } from "./screens";

const options = { manifest: true, views };

export default defineConfig({
  plugins: [react(), tailwindcss(), alto(options)],
  build: { rolldownOptions: { input: ["index.html", "reply.html", "drafts.html"] } },
});
