// A tiny app that dictates through the shell's voice the way appos-client's
// appos.voice.transcribe does (an "appos:voice" port, { op: "start" }), and
// writes the words into a textbox as they come: the settled segments, then
// the one being said. Errors land in #err. For voice.spec.ts.
import { expect, type Page } from "@playwright/test";
import { BundleBuilder } from "wbn";
import { appFrame, dropFile, openApp, openApps } from "./helpers";

const HTML = `<!doctype html><html><head><meta charset="utf-8"><title>Voice Probe</title></head>
<body><button id="mic">Mic</button><button id="stop">Stop</button>
<textarea id="box" aria-label="Message"></textarea><output id="err"></output><output id="provider"></output><output id="state">idle</output>
<script>
let port;
document.getElementById("mic").onclick = () => {
  const box = document.getElementById("box");
  const finals = [];
  let partial = "";
  const show = () => (box.value = [...finals, partial].filter(Boolean).join(" "));
  const ch = new MessageChannel();
  port = ch.port1;
  port.onmessage = (e) => {
    const d = e.data;
    if (d.event === "listening") { document.getElementById("provider").textContent = d.provider; document.getElementById("state").textContent = "listening"; }
    else if (d.event === "partial") { partial = d.text; show(); }
    else if (d.event === "final") { partial = ""; finals.push(d.text); show(); }
    else if (d.event === "error") document.getElementById("err").textContent = d.code + ": " + d.message;
    else if (d.event === "end") document.getElementById("state").textContent = "ended";
  };
  port.start();
  window.parent.postMessage({ type: "appos:voice" }, location.ancestorOrigins[0], [ch.port2]);
  port.postMessage({ op: "start", options: { language: "en-US" } });
};
document.getElementById("stop").onclick = () => port && port.postMessage({ op: "stop" });
</script>`;

/** The probe as an unsigned .wbn (appOS signs it on install). */
export function voiceProbeWbn(): Uint8Array {
  const b = new BundleBuilder("b2");
  b.addExchange("/", 200, { "content-type": "text/html; charset=utf-8" }, HTML);
  b.setPrimaryURL("/");
  return b.createBundle();
}

/** Installs and opens the probe, presses Mic, and allows the microphone in the shell's prompt. */
export async function openProbe(page: Page) {
  await page.goto("/");
  await dropFile(page, "voice.wbn", voiceProbeWbn());
  await expect((await openApps(page)).getByRole("button", { name: "Voice Probe", exact: true })).toBeVisible();
  await openApp(page, "Voice Probe");
  await appFrame(page).getByRole("button", { name: "Mic" }).click();
  const ask = page.getByTestId("permission-prompt");
  await expect(ask).toContainText("Voice Probe wants to use your microphone");
  await ask.getByRole("button", { name: "Allow", exact: true }).click();
}
