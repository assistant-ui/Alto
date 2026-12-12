// Settings → AI & voice: the user's own provider keys and choices. They live
// in the shell's IndexedDB (the dashboard origin), never in an app's origin,
// a bundle or a log line. Apps never read them: the shell makes the calls.
//
// A stopgap until appOS has a credential vault (appOS#3): in Desktop builds
// these belong in the OS keychain (Electron safeStorage).
import { META, req, store } from "../db";

export type VoiceChoice = "device" | "elevenlabs";

export interface AiSettings {
  anthropicKey?: string;
  elevenlabsKey?: string;
  /** Which provider serves appos.voice. Default: on this device. */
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
  await req(s.put(next, KEY));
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
