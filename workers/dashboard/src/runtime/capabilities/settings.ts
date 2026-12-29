// Settings → AI & voice, what this device keeps: the provider keys saved here and the choices. They live, as they were
// typed, in the shell's IndexedDB (the dashboard origin), never in an app's origin, a bundle or a log line. Apps never
// read them: the shell makes the calls. An Anthropic key is here only when it was saved signed out: one saved signed in
// is the account's alone (src/lib/ai-account.ts). An ElevenLabs key is always here, since the browser calls ElevenLabs itself.
//
// A stopgap until Alto has a credential vault (alto#3).
import { META, committed, req, store } from "../../lib/db";

export type VoiceChoice = "device" | "elevenlabs";

export interface AiSettings {
  anthropicKey?: string;
  elevenlabsKey?: string;
  /** Which provider serves alto.voice. Default: on this device. */
  voice?: VoiceChoice;
}

const KEY = "ai-settings";
const listeners = new Set<() => void>();

export async function loadAiSettings(): Promise<AiSettings> {
  return ((await req((await store("readonly", META)).get(KEY))) as AiSettings | undefined) ?? {};
}

export async function saveAiSettings(patch: Partial<AiSettings>): Promise<void> {
  const s = await store("readwrite", META);
  const next: AiSettings = { ...((await req(s.get(KEY))) as AiSettings | undefined), ...patch };
  for (const k of Object.keys(next) as (keyof AiSettings)[]) if (!next[k]) delete next[k];
  await committed(s.put(next, KEY));
  for (const fn of listeners) fn();
}

/** Takes the Anthropic key off this device, if it still is `key`. */
export async function forgetAnthropicKey(key: string): Promise<void> {
  const s = await store("readwrite", META);
  const { anthropicKey, ...rest } = ((await req(s.get(KEY))) as AiSettings | undefined) ?? {};
  if (anthropicKey !== key) return;
  await committed(s.put(rest, KEY));
  for (const fn of listeners) fn();
}

export function onAiSettingsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** "sk-ant-…a1b2": enough to recognize a key, never enough to use it. */
export function maskKey(key: string | undefined): string {
  if (!key) return "";
  return `${key.slice(0, Math.min(7, key.length - 4))}…${key.slice(-4)}`;
}
