// An app's name as appOS's own questions and notices show it (PermissionPrompts, SpendLimit, appos-host's built-in
// permission dialog): the app's own words, so on one line and at most 40 characters, never a paragraph that reads as
// appOS's.

export function shownName(name: string): string {
  const one = name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return one.length > 40 ? `${one.slice(0, 39)}…` : one || "This app";
}

/**
 * Text a person or a client typed, as appOS keeps it (a name in a token, a client's or device's name, a name in a
 * shared frame): one line, no control or format characters (bidi controls, zero-width ones), at most `max` characters.
 * Undefined when nothing is left. No imports: the cloud uses it too.
 */
export function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  const t = v.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim().slice(0, max).trim();
  return t || undefined;
}
