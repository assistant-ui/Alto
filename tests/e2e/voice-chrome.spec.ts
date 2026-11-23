// Google Chrome's own recognizer, hearing a recording through Chrome's fake mic, through the shell's voice into an
// app's textbox (voice.spec.ts stands a fake in for the recognizer). Off by default: it needs Google Chrome and its
// online speech service. APPOS_REAL_SPEECH_WAV=/path/to/hello.wav runs it, with a short spoken "hello …" (macOS:
// say -o hello.wav --data-format=LEI16@16000 "hello world").
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { appFrame } from "./helpers";
import { openProbe } from "./voice-probe";

// Chrome plays silence for a path it can't open, ".." included.
const wav = process.env.APPOS_REAL_SPEECH_WAV && resolve(process.env.APPOS_REAL_SPEECH_WAV);
test.skip(!wav, "Set APPOS_REAL_SPEECH_WAV to run it.");
test.use({
  channel: "chrome",
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-audio-capture=${wav}`] },
  permissions: ["microphone"],
});

test("on this device: the words Chrome hears on the shell's mic land in the app's textbox", async ({ page }) => {
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#provider")).toHaveText("device");
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue(/hello/i, { timeout: 20_000 });
  await expect(app.locator("#err")).toHaveText("");
});
