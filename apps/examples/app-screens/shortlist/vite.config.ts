import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";
import { candidate } from "./schemas.ts";

export default defineConfig({
  plugins: [alto({ screens: [{ html: "candidate.html", kind: "alto-os.com/candidate", input: candidate }] })],
});
