// Dictation: the browser's own speech recognition, where it has one (Chrome and Edge, whose maker turns the sound into
// text, and Safari). A frame gets the microphone only once the person allowed the app, as its page starts: the first time,
// Chat asks and starts again.
import { alto } from "@alto-os/sdk";

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
  onerror: (e: { error: string }) => void;
  onend: () => void;
  start(): void;
  stop(): void;
}
const Recognizer = (window as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition }).SpeechRecognition ?? (window as { webkitSpeechRecognition?: new () => Recognition }).webkitSpeechRecognition;
export const canDictate = !!Recognizer;

/** Listens: `heard` gets all that was said so far, each time there is more; `ended`, why it is over, in words where something is wrong. */
export function dictate({ heard, ended, mayRestart }: { heard: (text: string) => void; ended: (problem?: string) => void; mayRestart: () => boolean }): { stop(): void } {
  const r = new Recognizer!();
  r.lang = navigator.language;
  r.continuous = true;
  r.interimResults = true;
  let problem: string | undefined;
  let refused = false;
  r.onresult = (e) => heard(Array.from(e.results, (one) => one[0]!.transcript).join(" ").replace(/\s+/g, " ").trim());
  r.onerror = ({ error }) => {
    if (error === "not-allowed" || error === "service-not-allowed") refused = true;
    else if (error === "audio-capture") problem = "No microphone was found.";
    else if (error !== "no-speech" && error !== "aborted") problem = "Dictation stopped: this browser's speech service didn't answer.";
  };
  r.onend = () => void (refused ? allow(mayRestart) : Promise.resolve(problem)).then(ended, () => ended("Dictation didn't start. Try again."));
  r.start();
  return { stop: () => r.stop() };
}

/** After a refusal: asks the person where they never were, and starts the page again to have the microphone. The words where that doesn't help. */
async function allow(mayRestart: () => boolean): Promise<string | undefined> {
  const was = await alto.permissions.query("microphone");
  if (was === "granted" && sessionStorage.getItem("mic")) return "This browser doesn't let Chat listen. Your keyboard's own dictation works.";
  if (was !== "granted" && (await alto.permissions.request("microphone")) !== "granted") return "Chat isn't allowed to use the microphone. Allow it in Settings, under App permissions.";
  if (!mayRestart()) return "Allowed. Press Dictate again once this answer is done.";
  sessionStorage.setItem("mic", "1");
  await alto.restart();
  return undefined;
}
