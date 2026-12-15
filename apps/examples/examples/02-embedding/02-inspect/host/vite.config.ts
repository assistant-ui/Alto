import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The host page. `npm run build:app` first builds the app in ../app and copies its bundle into public/apps/, which
// this serves.
export default defineConfig({
  plugins: [react()],
});
