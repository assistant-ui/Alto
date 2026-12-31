import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [alto({ screens: [{ html: "candidate.html", type: "candidate", calls: ["candidate"] }] })],
});
