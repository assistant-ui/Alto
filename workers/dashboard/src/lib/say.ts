/** The shell's own words about something just done, or what went wrong with it: shell/panels/said.tsx shows them for a moment. */
export const SAY = "alto:say";

export function say(text: string, problem = false): void {
  window.dispatchEvent(new CustomEvent(SAY, { detail: { text, problem } }));
}

/** Says what went wrong. */
export const failed = (e: unknown): void => say(e instanceof Error ? e.message : String(e), true);

/** Says what is going on until the returned function is called, with a Cancel. */
export const SAY_WHILE = "alto:say-while";
export interface Going {
  text: string;
  cancel: () => void;
  signal: AbortSignal;
}

export function sayWhile(text: string, cancel: () => void): () => void {
  const over = new AbortController();
  window.dispatchEvent(new CustomEvent<Going>(SAY_WHILE, { detail: { text, cancel, signal: over.signal } }));
  return () => over.abort();
}
