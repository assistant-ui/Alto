// An app's name as Alto's own questions and notices show it (PermissionPrompts, SpendLimit, @alto-os/host's built-in
// permission dialog): the app's own words, so on one line and at most 40 characters, never a paragraph that reads as
// Alto's. A name that reads as Alto's own says it isn't, unless the app
// is Alto's, by its `did` (or, for an app that isn't signed, its URL, which never is). A name with no app behind it, as a file's, is plainName.
import { LOOKALIKES } from "./lookalikes.ts";

export function shownName(name: string, did: string): string {
  return readsAsAlto(oneLine(name)) && !ALTO_APP.test(did) ? `${plainName(name, 40 - NOT_ALTO.length)}${NOT_ALTO}` : plainName(name);
}

/** A name on one line, at most `max` characters. */
export function plainName(name: string, max = 40): string {
  const one = oneLine(name);
  return one.length > max ? `${cut(one, max - 1)}…` : one || "This app";
}
const oneLine = (name: string) => drawn(name).replace(/\s+/g, " ").trim();
/** Its first `max` characters, never half an emoji. */
const cut = (text: string, max: number) => text.slice(0, max).replace(/[\ud800-\udbff]$/, "").trim();

/**
 * Characters that draw nothing: control and format ones (bidi controls, zero-width ones), Unicode's default ignorable
 * ones (Hangul fillers, variation selectors), the blank Braille pattern and the blank note. They would hide one name in
 * another ("A\u115flto"), or be a name that shows as nothing.
 */
const UNDRAWN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}]/u;
/**
 * Where a joiner or a selector does change what is drawn, so it stays: a selector or a joiner inside an emoji, a non-joiner
 * between Arabic-script letters (Persian), and either joiner beside an Indic virama (as IDNA allows them, RFC 5892 A.1, A.2).
 */
const VIRAMA = "\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca";
const DRAWS = new RegExp(
  `(?<=\\p{Extended_Pictographic})\\ufe0f|(?<=[0-9#*])\\ufe0f(?=\\u20e3)|(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\ufe0f])\\u200d(?=\\p{Extended_Pictographic})|(?<=\\p{Script=Arabic})\\u200c(?=\\p{Script=Arabic})|(?<=[${VIRAMA}])[\\u200c\\u200d]|\\u200d(?=[${VIRAMA}])`,
  "u",
);
const UNDRAWN_ALONE = new RegExp(`(${DRAWS.source})|${UNDRAWN.source}`, "gu");
/** `text` without the characters that draw nothing. White space stays, as spaces (but U+FEFF, which \s has, draws none). */
const drawn = (text: string) => text.replace(/[^\S\ufeff]/g, " ").replace(UNDRAWN_ALONE, "$1");

const NOT_ALTO = " (not by Alto)";
/** Alto's own apps, by their DIDs, old and new: on its own hosts, its maker's (the Board), and its Mint store's. */
const ALTO_APP = /^did:web:(alto-os\.com:apps:|appos\.assistant-ui\.workers\.dev:(apps:|shell:|mint:assistant-ui:)|assistant-ui\.com:apps:)[a-z0-9-]+$/;
/** What an eye takes for one of Alto's letters, in any script, by the letter it reads as (lookalikes.ts). */
const ALIKE = new Map(Object.entries(LOOKALIKES).flatMap(([to, from]) => [...from].map((c) => [c, to] as const)));

/** Whether a name's first word reads as Alto ("Alto", "AIto Security", "A l t o"): in Alto's own questions and notices it would pass for Alto. */
function readsAsAlto(name: string): boolean {
  const folded = [...name.normalize("NFKD").replace(/\p{M}/gu, "")]
    .map((c) => ALIKE.get(c) ?? ALIKE.get(c.toLowerCase()) ?? c.toLowerCase())
    .join("");
  return /^[^a-z0-9]*(alto|a[^a-z0-9]l[^a-z0-9]t[^a-z0-9]o)(?![a-z0-9])/.test(folded);
}

/**
 * Text a person or a client typed, as Alto keeps it (a name in a token, a client's or device's name, a name in a
 * shared frame): one line, no characters that draw nothing (drawn), at most `max` characters.
 * Undefined when nothing is left. The cloud and altod use it too.
 */
export function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  return cut(oneLine(v), max) || undefined;
}
