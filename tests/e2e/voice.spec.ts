// An app's dictation through the shell's voice (src/lib/capabilities/voice.ts): the shell holds the mic and the
// provider, the app's textbox gets the words. Headless Chrome can't recognize speech, so the shell's recognizer is a
// stand-in that "hears" a fixed sentence, and ElevenLabs is answered by page.route. The mic is Chrome's fake device.
import { expect, test, type Page } from "@playwright/test";
import { voiceProbeWbn } from "./voice-probe";
import { appFrame, dropFile, openApp, openApps } from "./helpers";

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  permissions: ["microphone"],
});

/** The shell's SpeechRecognition: on start, says "hello" (interim), then "hello world" (final). */
const fakeRecognizer = () => {
  if (window.top !== window) return;
  class FakeRecognition extends EventTarget {
    lang = "";
    continuous = false;
    interimResults = false;
    started = 0;
    start() {
      (window as unknown as { recognitionStarts: number }).recognitionStarts = ++FakeRecognition.starts;
      const result = (transcript: string, isFinal: boolean) =>
        Object.assign(new Event("result"), { resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
      // Once per page: a recognizer restarted after its "end" hears nothing more.
      if (FakeRecognition.starts > 1) return;
      setTimeout(() => this.dispatchEvent(result("hello", false)), 50);
      setTimeout(() => this.dispatchEvent(result("hello world", true)), 100);
    }
    stop() {
      setTimeout(() => this.dispatchEvent(new Event("end")), 0);
    }
    abort() {
      this.stop();
    }
    static starts = 0;
  }
  Object.assign(window, { SpeechRecognition: FakeRecognition, webkitSpeechRecognition: FakeRecognition });
};

async function openProbe(page: Page) {
  await page.goto("/");
  await dropFile(page, "voice.wbn", voiceProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "Voice Probe", exact: true })).toBeVisible();
  await openApp(page, "Voice Probe");
  await appFrame(page).getByRole("button", { name: "Mic" }).click();
  const ask = page.getByTestId("permission-prompt");
  await expect(ask).toContainText("Voice Probe wants to use your microphone");
  await ask.getByRole("button", { name: "Allow", exact: true }).click();
}

test("on this device: the words the shell hears land in the app's textbox", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#provider")).toHaveText("device");
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue("hello world");
  await expect(app.locator("#err")).toHaveText("");
});
