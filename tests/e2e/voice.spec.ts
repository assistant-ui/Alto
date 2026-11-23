// An app's dictation through the shell's voice (src/lib/capabilities/voice.ts): the shell holds the mic and the
// provider, the app's textbox gets the words. Headless Chrome can't recognize speech, so the shell's recognizer is a
// stand-in that "hears" a fixed sentence, and ElevenLabs is answered by page.route. The mic is Chrome's fake device.
import { expect, test, type Page } from "@playwright/test";
import { openProbe } from "./voice-probe";
import { appFrame } from "./helpers";

test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  permissions: ["microphone"],
});

/**
 * The shell's SpeechRecognition: fires "start", then says "hello" (interim) and "hello world" (final). It notes whether
 * it was started on a MediaStreamTrack (window.recognitionTracks). With window.recognizerMode: "silent" never starts;
 * "quick-end" ends right after starting; "local-refused" refuses processLocally with service-not-allowed.
 */
const fakeRecognizer = () => {
  if (window.top !== window) return;
  const w = window as unknown as { recognitionStarts: number; recognitionTracks: boolean[]; recognizerMode?: string };
  w.recognitionTracks = [];
  class FakeRecognition extends EventTarget {
    lang = "";
    continuous = false;
    interimResults = false;
    processLocally = false;
    start(track?: unknown) {
      w.recognitionStarts = ++FakeRecognition.starts;
      w.recognitionTracks.push(track instanceof MediaStreamTrack);
      const fire = (type: string, extra = {}) => this.dispatchEvent(Object.assign(new Event(type), extra));
      const result = (transcript: string, isFinal: boolean) =>
        Object.assign(new Event("result"), { resultIndex: 0, results: [Object.assign([{ transcript }], { isFinal })] });
      if (w.recognizerMode === "silent") return;
      setTimeout(() => fire("start"), 10);
      if (w.recognizerMode === "quick-end") return void setTimeout(() => fire("end"), 30);
      if (w.recognizerMode === "local-refused" && this.processLocally) {
        setTimeout(() => fire("error", { error: "service-not-allowed" }), 20);
        return void setTimeout(() => fire("end"), 25);
      }
      // Once per page: a recognizer restarted after its "end" hears nothing more.
      if (FakeRecognition.heard) return;
      FakeRecognition.heard = true;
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
    static heard = false;
    static available = async () => (w.recognizerMode === "local-refused" ? "available" : "unavailable");
  }
  Object.assign(window, { SpeechRecognition: FakeRecognition, webkitSpeechRecognition: FakeRecognition });
};

test("on this device: the words the shell hears land in the app's textbox", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#provider")).toHaveText("device");
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue("hello world");
  await expect(app.locator("#err")).toHaveText("");
  // On the shell's own mic track: Chrome's recognizer opening a second capture beside the shell's fails.
  expect(await page.evaluate(() => (window as unknown as { recognitionTracks: boolean[] }).recognitionTracks)).toEqual([true]);
});

test("on this device: a recognizer that never starts ends the session with an error the app shows", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await page.addInitScript(() => Object.assign(window, { recognizerMode: "silent" }));
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#err")).toContainText("didn't start", { timeout: 10_000 });
  await expect(app.locator("#state")).toHaveText("ended");
});

test("on this device: recognition that ends as soon as it starts ends with an error, not a silent loop", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await page.addInitScript(() => Object.assign(window, { recognizerMode: "quick-end" }));
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#err")).toContainText("keeps stopping");
  await expect(app.locator("#state")).toHaveText("ended");
  expect(await page.evaluate(() => (window as unknown as { recognitionStarts: number }).recognitionStarts)).toBe(3);
});

test("on this device: when on-device recognition is refused, the online service takes over", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await page.addInitScript(() => Object.assign(window, { recognizerMode: "local-refused" }));
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue("hello world");
  await expect(app.locator("#err")).toHaveText("");
});

async function pickElevenLabs(page: Page, key?: string) {
  await page.goto("/settings");
  await page.getByLabel("Transcription provider").selectOption("elevenlabs");
  if (key) {
    await page.getByLabel("ElevenLabs API key").fill(key);
    await page.getByLabel("ElevenLabs API key").press("Enter");
    await expect(page.getByText(`${key.slice(0, 7)}…${key.slice(-4)}`)).toBeVisible();
  }
}

test("ElevenLabs with no key: dictation runs on this device, and a notice at the top leads to Settings", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await pickElevenLabs(page);
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#provider")).toHaveText("device");
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue("hello world");
  const notice = page.getByTestId("voice-notice");
  await expect(notice).toContainText("No ElevenLabs key is set in appOS Settings → AI & voice. Dictating on this device for now.");
  await page.screenshot({ path: "test-results/voice-notice.png" });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.screenshot({ path: "test-results/voice-notice-dark.png" });
  await notice.getByRole("button", { name: "Open Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(notice).toHaveCount(0);
});

test("ElevenLabs refuses the key: dictation runs on this device, and the notice says the key was refused", async ({ page }) => {
  await page.addInitScript(fakeRecognizer);
  await page.route("https://api.elevenlabs.io/**", (r) => r.fulfill({ status: 401, body: "{}" }));
  await pickElevenLabs(page, "sk_test_refused_key_123456");
  await openProbe(page);
  const app = appFrame(page);
  await expect(app.locator("#provider")).toHaveText("device");
  await expect(app.getByRole("textbox", { name: "Message" })).toHaveValue("hello world");
  await expect(app.locator("#err")).toHaveText("");
  await expect(page.getByTestId("voice-notice")).toContainText("ElevenLabs refused the key in appOS Settings → AI & voice");
});

