import { alto } from "@alto-os/sdk/vite";
import { defineConfig } from "vite";
import { candidate, role, state, step } from "./schemas.ts";

export default defineConfig({
  plugins: [alto({
    screens: [
      { html: "candidate.html", kind: "alto-os.com/candidate", input: candidate, output: step },
      { html: "role.html", kind: "alto-os.com/role", input: role, output: state },
    ],
  })],
});
