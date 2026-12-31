/** JSON passed between an app and its embedder. Undefined omits the value. */
export function dataText(data: unknown): string | undefined {
  if (data === undefined) return;
  let text: string | undefined;
  try {
    text = JSON.stringify(data);
  } catch (cause) {
    throw new TypeError("data must be JSON.", { cause });
  }
  if (text === undefined) throw new TypeError("data must be JSON.");
  if (new TextEncoder().encode(text).length > 64 * 1024) throw new RangeError("data must be at most 64 KB of JSON.");
  return text;
}

/** How an answered card ended: what the app answered, and what it showed then (alto.card). */
export type Handled = { shown?: unknown; answer: unknown };

/** The id whoever shows a card gives it. */
export const isCardId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(id);
