// An app's name as appOS's own questions and notices show it (PermissionPrompts, SpendLimit, appos-host's built-in
// permission dialog): the app's own words, so on one line and at most 40 characters, never a paragraph that reads as
// appOS's.

export function shownName(name: string): string {
  const one = name.replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
  return one.length > 40 ? `${one.slice(0, 39)}…` : one || "This app";
}
