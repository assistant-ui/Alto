// An app's own CLI (manifest appos.cli, docs/appos-cli.md "An app's own CLI"): where it is published, beside the app's
// DID document, and the one line that installs and runs it (packages/appos-client/src/cli-line.ts).
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { cliInstallLine, cliUrl } from "../../packages/appos-client/src/cli-line";

describe("an app's CLI", () => {
  it("is published beside the app's DID document", () => {
    expect(cliUrl("did:web:appos.assistant-ui.workers.dev:apps:tracelake", "tracelake")).toBe("https://appos.assistant-ui.workers.dev/apps/tracelake/tracelake.mjs");
    expect(cliUrl("did:web:localhost%3A10071:apps:x", "x")).toBe("https://localhost:10071/apps/x/x.mjs");
    expect(cliUrl("did:key:z6Mk", "x")).toBeUndefined();
    expect(cliUrl("did:web:a.example", "Bad Name")).toBeUndefined();
  });

  it("one line installs it to ~/.local/bin and runs it, each argument read back exactly by the shell", () => {
    const line = cliInstallLine("did:web:a.example:apps:t", "t", ["login", "https://a.example/ada/My Traces", "it's"])!;
    expect(line).toBe("mkdir -p ~/.local/bin && curl -fsSL https://a.example/apps/t/t.mjs -o ~/.local/bin/t && chmod +x ~/.local/bin/t && ~/.local/bin/t login 'https://a.example/ada/My Traces' 'it'\\''s'");
    // The shell's own reading of the arguments: echo them one per line instead of running anything.
    const args = line.split(" && ").at(-1)!.replace("~/.local/bin/t", "printf '%s\\n'");
    expect(execFileSync("sh", ["-c", args], { encoding: "utf8" })).toBe("login\nhttps://a.example/ada/My Traces\nit's\n");
  });

  it("has no line for a command that isn't a command name, which would go into the line unquoted", () => {
    for (const command of ["t; rm -rf ~", "t$(id)", "../t", "T", "-t", "t".repeat(33), ""]) {
      expect(cliInstallLine("did:web:a.example:apps:t", command)).toBeUndefined();
    }
    expect(cliInstallLine("did:key:z6Mk", "t")).toBeUndefined();
  });
});
