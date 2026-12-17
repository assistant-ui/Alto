import { appos } from "@assistant-ui/appos/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), appos()],
});
