// The VS Code app's extension host page as its build ships it (apps/vscode/workbench/extension-host-page.ts): the
// sandbox's companion rule in the page's placeholder, the local sandbox's origin in its CSP only for a local build, and
// a CSP hash that matches the page's script.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { extensionHostPage } from "../../apps/vscode/workbench/extension-host-page";

// The shape of patches/extension-host-own-origin.patch's page, with its placeholder.
const PAGE = `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="
			default-src 'none';
			script-src 'self' 'unsafe-eval' 'sha256-old=' https: http://localhost:* blob:;
			connect-src 'self' data: https: wss: http://localhost:* http://127.0.0.1:*;"/></head><body><script>
	const companionOf = undefined/*appos:companion-app*/;
</script></body></html>`;

const label = "a".repeat(52);
const scriptOf = (page: string) => /<script>([\s\S]*?)<\/script>/.exec(page)![1];
/** What the page's companionOf is on `origin`. */
const companionOf = (page: string, origin: string) => new Function("location", `${scriptOf(page)}; return companionOf;`)({ origin });

describe("the extension host page in the bundle", () => {
  it("names the app's origin as the only foreign parent on its companion origin, and nothing elsewhere", () => {
    const page = extensionHostPage(PAGE, { local: false });
    expect(companionOf(page, `https://${label}-companion.apps.auiusercontent.com`)).toBe(`https://${label}.apps.auiusercontent.com`);
    expect(companionOf(page, `http://${label}-companion.localhost:10032`)).toBe(`http://${label}.localhost:10032`);
    expect(companionOf(page, `https://${label}-companion.evil.example`)).toBeUndefined();
    expect(companionOf(page, "https://x-companion.apps.auiusercontent.com")).toBeUndefined();
    expect(companionOf(page, `https://${label}.apps.auiusercontent.com`)).toBeUndefined();
  });

  it("takes the local sandbox's origins only in a local build", () => {
    expect(extensionHostPage(PAGE, { local: false })).not.toContain("*.localhost");
    const local = extensionHostPage(PAGE, { local: true });
    expect(local).toContain("http://localhost:* http://*.localhost:* blob:;");
    expect(local).toContain("connect-src 'self' data: https: wss: http://localhost:* http://*.localhost:* http://127.0.0.1:*;");
  });

  it("hashes the script it ships", () => {
    for (const local of [false, true]) {
      const page = extensionHostPage(PAGE, { local });
      expect(page).toContain(`'sha256-${createHash("sha256").update(scriptOf(page)).digest("base64")}'`);
    }
  });

  it("refuses a page without the placeholder: the workbench is from before patches/extension-host-own-origin.patch", () => {
    expect(() => extensionHostPage(PAGE.replace("undefined/*appos:companion-app*/", "undefined"), { local: false })).toThrow(/vscode:workbench/);
  });
});
