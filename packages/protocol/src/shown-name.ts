// An app's name as Alto's own questions and notices show it (PermissionPrompts, SpendLimit, @alto-os/shell's built-in
// permission dialog): the app's own words, so on one line and at most 40 characters, never a paragraph that reads as
// Alto's. A name that reads as Alto's own says it isn't, unless the app
// is Alto's, by its `did` (or, for an app that isn't signed, its URL, which never is). A name with no app behind it is plainName; a file's, whole, fileName.
import { cut } from "./cut.ts";
import { LOOKALIKES } from "./lookalikes.ts";

export function shownName(name: string, did: string): string {
  return readsAsAlto(oneLine(name)) && !ALTO_APP.test(did) ? `${plainName(name, 40 - NOT_ALTO.length)}${NOT_ALTO}` : plainName(name);
}

/** A name on one line, at most `max` characters. */
export function plainName(name: string, max = 40): string {
  const one = oneLine(name);
  return one.length > max ? `${cut(one, max - 1)}…` : one || "This app";
}
/**
 * A name between quotation marks, in a sentence of Alto's that is a plain string (a browser's own question, an error): others may have chosen
 * it, so no mark in it closes them. What is drawn has it in an element of its own too: QuotedName (dashboard components/file-name.tsx).
 */
export const quotedName = (name: string, max?: number): string => `“${plainName(name.replace(/\p{Quotation_Mark}/gu, "'"), max)}”`;
/**
 * A file's name as Alto shows it, whole: someone else may have given it, so nothing in it hides. Undefined when nothing
 * would show. Only for showing it: whatever saves a file's name, or sends it on to be saved, uses the name as it is.
 */
export const fileName = (name: string | undefined): string | undefined => (name && oneLine(name)) || undefined;
const oneLine = (name: string) => drawn(name).replace(/\s+/g, " ").trim();

/**
 * Characters that draw nothing: control and format ones (bidi controls, zero-width ones), Unicode's default ignorable
 * ones (Hangul fillers, variation selectors), the blank Braille pattern and the blank note. They would hide one name in
 * another ("A\u115flto"), or be a name that shows as nothing.
 */
const UNDRAWN = /[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800\u{1d159}]/u;
/**
 * Where one does change what is drawn, so it stays: a selector or a joiner inside an emoji, the tags of the flags of
 * England, Scotland and Wales, a non-joiner between Arabic-script letters (Persian), either joiner beside an Indic virama
 * (as IDNA allows them, RFC 5892 A.1, A.2), and the selector that picks a form of a Han (Japanese names) or a Mongolian
 * letter.
 */
const VIRAMA = "\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca";
const DRAWS = /* @__PURE__ */ new RegExp(
  `(?<=\\p{Extended_Pictographic})[\\ufe0e\\ufe0f]|\\u{1f3f4}\\u{e0067}\\u{e0062}(?:\\u{e0065}\\u{e006e}\\u{e0067}|\\u{e0073}\\u{e0063}\\u{e0074}|\\u{e0077}\\u{e006c}\\u{e0073})\\u{e007f}|(?<=\\p{Script=Han})[\\u{e0100}-\\u{e01ef}]|(?<=(?![\\u180b-\\u180d\\u180f])\\p{Script=Mongolian})[\\u180b-\\u180d\\u180f]|(?<=[0-9#*])\\ufe0f(?=\\u20e3)|(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\ufe0f])\\u200d(?=\\p{Extended_Pictographic})|(?<=\\p{Script=Arabic}\\p{M}*)\\u200c(?=\\p{Script=Arabic})|(?<=[${VIRAMA}])[\\u200c\\u200d]|\\u200d(?=[${VIRAMA}])`,
  "u",
);
const UNDRAWN_ALONE = /* @__PURE__ */ (() => new RegExp(`(${DRAWS.source})|${UNDRAWN.source}`, "gu"))();
/** `text` with `as` in the place of each character that draws nothing. One that changes what is drawn where it stands stays, unless `drops` says no. */
export const undrawn = (text: string, as: (c: string) => string, drops: (c: string) => boolean = () => false) => text.replace(UNDRAWN_ALONE, (c: string, draws?: string) => (draws !== undefined && !drops(draws) ? draws : as(c)));
/** `text` without the characters that draw nothing. White space stays, as spaces (but U+FEFF, which \s has, draws none). */
const drawn = (text: string) => undrawn(text.replace(/[^\S\ufeff]/g, " "), () => "");

const NOT_ALTO = " (not by Alto)";
/** Alto's own apps, by their DIDs, old and new: on its own hosts, its maker's (the Board), and its Mint store's. */
const ALTO_APP = /^did:web:(alto-os\.com:apps:|appos\.assistant-ui\.workers\.dev:(apps:|shell:|mint:assistant-ui:)|assistant-ui\.com:apps:)[a-z0-9-]+$/;
/** What an eye takes for one of Alto's letters, in any script, by the letter it reads as. */
const ALIKE = /* @__PURE__ */ new Map(/* @__PURE__ */ Object.entries(LOOKALIKES).flatMap(([to, from]) => [...from].map((c) => [c, to] as const)));

function fold(name: string): string {
  return [...name.normalize("NFKD").replace(/\p{M}/gu, "")]
    .map((c) => ALIKE.get(c) ?? ALIKE.get(c.toLowerCase()) ?? c.toLowerCase())
    .join("");
}

/** Whether a name's first word reads as Alto ("Alto", "AIto Security", "A l t o"): in Alto's own questions and notices it would pass for Alto. */
const readsAsAlto = (name: string): boolean => /^[^a-z0-9]*(alto|a[^a-z0-9]l[^a-z0-9]t[^a-z0-9]o)(?![a-z0-9])/.test(fold(name));

/** A name as an eye reads it, for looksLike: its letters and digits alone, in one case, without marks. */
const read = (name: string) => fold(oneLine(name)).replace(/[^\p{L}\p{N}]/gu, "");
/** Whether two apps' names read as the same one ("Docs", "DOCS", "D\u043ecs"). */
export const looksLike = (a: string, b: string): boolean => read(a) !== "" && read(a) === read(b);

/**
 * Text a person or a client typed, as Alto keeps it (a name in a token, a client's or device's name, a name in a
 * shared frame): one line, no characters that draw nothing (drawn), at most `max` characters.
 * Undefined when nothing is left. The cloud and altod use it too.
 */
export function cleanText(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  return cut(oneLine(v), max) || undefined;
}
