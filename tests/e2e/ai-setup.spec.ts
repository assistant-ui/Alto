// An app's AI call with no provider set up: the shell itself offers
// "Set up AI", so the app needs no button for it.
import { expect, test } from "@playwright/test";
import { aiProbeWbn } from "./ai-probe";
import { appFrame, dropFile, openApp, openApps } from "./helpers";

test("no AI set up: the shell offers Settings, the app gets not-configured", async ({ page }) => {
  await page.goto("/");
  await dropFile(page, "probe.wbn", aiProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "AI Probe", exact: true })).toBeVisible();
  await openApp(page, "AI Probe");
  await appFrame(page).getByRole("button", { name: "Ask" }).click();

  // First the permission, then the setup notice.
  const ask = page.getByTestId("permission-prompt");
  await expect(ask).toContainText("AI Probe wants to use AI");
  await ask.getByRole("button", { name: "Allow", exact: true }).click();

  const setup = page.getByTestId("ai-setup-prompt");
  await expect(setup).toContainText("AI Probe wants to use AI");
  await expect(appFrame(page).locator("#out")).toHaveText(/^not-configured: /);
  await setup.getByRole("button", { name: "Set up AI" }).click();
  await expect(setup).toBeHidden();
  await expect(page).toHaveURL(/\/settings$/);
});

/** Anthropic's streamed answer, with `output` tokens of usage. */
function anthropicSse(output: number): string {
  const events: [string, unknown][] = [
    ["message_start", { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: "claude-haiku-5-5", content: [], stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } }],
    ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
    ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "hello" } }],
    ["content_block_stop", { type: "content_block_stop", index: 0 }],
    ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: output } }],
    ["message_stop", { type: "message_stop" }],
  ];
  return events.map(([e, d]) => `event: ${e}\ndata: ${JSON.stringify(d)}\n\n`).join("");
}

test("a spend limit from the prompt: the app gets over-limit once it is spent, and the user raises it", async ({ page }) => {
  // 100,000 output tokens of Haiku 5.5 a call: $0.05.
  await page.route("https://api.anthropic.com/**", (route) =>
    route.fulfill({ status: 200, headers: { "content-type": "text/event-stream" }, body: anthropicSse(100_000) }),
  );
  await page.goto("/settings");
  await page.getByLabel("Anthropic API key").fill("sk-ant-test-e2e-0123456789abcdef");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("sk-ant-…cdef")).toBeVisible();
  await expect(page.getByText(/^On this device\./)).toBeVisible();

  await page.goto("/");
  await dropFile(page, "probe.wbn", aiProbeWbn());
  await openApp(page, "AI Probe");
  const ask = () => appFrame(page).getByRole("button", { name: "Ask" }).click();
  await ask();

  // The prompt: $5/day picked; a custom $0.01 instead.
  const prompt = page.getByTestId("permission-prompt");
  await expect(prompt.getByRole("radio", { name: "$5/day" })).toHaveAttribute("aria-checked", "true");
  for (const name of ["$1/day", "$20/day", "No limit", "Custom"]) await expect(prompt.getByRole("radio", { name })).toBeVisible();
  await prompt.getByRole("radio", { name: "Custom" }).click();
  await prompt.getByLabel("Custom limit in dollars a day").fill("0.01");
  await prompt.screenshot({ path: "test-results/ai-limit-prompt.png" });
  await prompt.getByRole("button", { name: "Allow", exact: true }).click();
  await expect(appFrame(page).locator("#out")).toHaveText("hello");

  // $0.05 spent of $0.01: the next call is refused, and the shell offers a higher limit.
  await ask();
  await expect(appFrame(page).locator("#out")).toHaveText(/^over-limit: .*\$0\.01\/day/);
  const notice = page.getByTestId("ai-limit-notice");
  await expect(notice).toContainText("AI Probe reached its AI spend limit for today.");
  await page.screenshot({ path: "test-results/ai-limit-notice.png" });
  await notice.getByRole("button", { name: "Raise limit" }).click();
  const raise = page.getByTestId("raise-limit");
  await raise.getByRole("radio", { name: "$20/day" }).click();
  await raise.getByRole("button", { name: "Save" }).click();
  await expect(raise).toBeHidden();
  await ask();
  await expect(appFrame(page).locator("#out")).toHaveText("hello");

  // Settings: today's spend, the limit, and AI turned off.
  await page.goto("/settings");
  const app = page.locator(".settings-app", { hasText: "AI Probe" });
  await expect(app.getByTestId("ai-spend")).toContainText("Today $0.10 of $20/day");
  await app.getByRole("button", { name: "Change limit" }).click();
  await app.getByRole("radio", { name: "No limit" }).click();
  await app.getByRole("button", { name: "Save" }).click();
  await expect(app.getByTestId("ai-spend")).toContainText("Today $0.10 · No limit");
  await app.screenshot({ path: "test-results/ai-limit-settings.png" });
  await app.getByRole("button", { name: "Turn off" }).click();
  await expect(app.getByTestId("ai-spend")).toBeHidden();
});
