// Sign out (src/lib/cloud.ts signOut): a top-level POST form to aui-auth's
// logout, so the browser follows its redirect to accounts' end-session; and
// the dashboard CSP's form-action, which must let that form and its
// redirects through and nothing else (dashboard/csp.ts).
import { afterEach, describe, expect, it, vi } from "vitest";
import { signOut } from "../../src/lib/cloud";
import { csp } from "../../dashboard/csp";

function fakeDocument() {
  const appended: unknown[] = [];
  const form = { method: "", action: "", hidden: false, submit: vi.fn() };
  const doc = {
    createElement: vi.fn(() => form),
    body: { append: (el: unknown) => appended.push(el) },
  };
  return { doc: doc as unknown as Pick<Document, "createElement" | "body">, form, appended };
}

describe("signOut", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("submits a hidden POST form to /api/auth/logout, never a fetch", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { doc, form, appended } = fakeDocument();
    signOut(doc);
    expect(doc.createElement).toHaveBeenCalledWith("form");
    expect(form).toMatchObject({ method: "post", action: "/api/auth/logout", hidden: true });
    expect(appended).toEqual([form]);
    expect(form.submit).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("forgets a saved return fragment, and still signs out when storage is blocked", () => {
    const removeItem = vi.fn(() => {
      throw new Error("blocked");
    });
    vi.stubGlobal("sessionStorage", { removeItem });
    const { doc, form } = fakeDocument();
    signOut(doc);
    expect(removeItem).toHaveBeenCalledWith("appos:return-hash");
    expect(form.submit).toHaveBeenCalledOnce();
  });
});

describe("dashboard CSP form-action", () => {
  const formAction = (policy: string) => policy.split("; ").find((d) => d.startsWith("form-action "));

  it("allows this origin and the accounts issuer's origin only", () => {
    expect(formAction(csp("https://*.apps.auiusercontent.com", "https://accounts.assistant-ui.com"))).toBe(
      "form-action 'self' https://accounts.assistant-ui.com",
    );
    // An issuer with a path still names just its origin.
    expect(formAction(csp("x", "https://accounts.assistant-ui.com/api/auth"))).toBe("form-action 'self' https://accounts.assistant-ui.com");
  });

  it("keeps forms on this origin while sign-in isn't set up, or for an issuer that isn't a URL", () => {
    expect(formAction(csp("x"))).toBe("form-action 'self'");
    expect(formAction(csp("x", "not a url; script-src *"))).toBe("form-action 'self'");
  });

  it("leaves the rest of the policy as it was", () => {
    const policy = csp("https://*.apps.auiusercontent.com", "https://accounts.assistant-ui.com");
    expect(policy).toContain("frame-src https://*.apps.auiusercontent.com");
    expect(policy).toContain("frame-ancestors 'none'");
    expect(policy).toContain("base-uri 'none'");
  });
});
