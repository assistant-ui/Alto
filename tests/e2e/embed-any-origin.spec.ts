// @assistant-ui/appos-host from an origin on no list: any https site, or localhost or 127.0.0.1, may
// embed (sandbox/src/frame-policy.ts).
import { expect, test } from "@playwright/test";
import { signedAiProbe } from "./ai-probe";
import { SANDBOX_PORT } from "./helpers";

const SANDBOX = `http://{key}.localhost:${SANDBOX_PORT}`;
const EMBEDDER = "http://localhost:10199";

// A page served through page.route counts as public to Chrome's Local
// Network Access checks, which then block it from framing the local sandbox.
test.use({ launchOptions: { args: ["--disable-features=LocalNetworkAccessChecks"] } });

test("any site can embed: not only appOS's own origins", async ({ page, baseURL }) => {
  // localhost:10199 is on no list (any https site, or localhost or 127.0.0.1, may
  // embed). The page and its modules come from the dev server through the route.
  await page.route(`${EMBEDDER}/**`, async (route) => {
    const u = new URL(route.request().url());
    route.fulfill({ response: await route.fetch({ url: `${baseURL}${u.pathname}${u.search}` }) });
  });
  const { bytes } = await signedAiProbe();
  await page.route("**/__test/probe.swbn", (route) => route.fulfill({ body: Buffer.from(bytes) }));
  const params = new URLSearchParams({ src: "/__test/probe.swbn", sandbox: SANDBOX });
  await page.goto(`${EMBEDDER}/tests/e2e/embed/index.html?${params}`);
  const frame = page.frameLocator("iframe");
  await frame.getByRole("button", { name: "Ask" }).click();
  await expect(frame.locator("#out")).toHaveText("fake reply to ping");
});
