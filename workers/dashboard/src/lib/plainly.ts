// Words somebody is asked about, shown so that none of them hide (agents/assistant/start-sheet.tsx).
import { undrawn } from "./shown-name.ts";

const numberOf = (c: string) => [...c].map((one) => `[U+${one.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}]`).join("");
/** The forms of a Han letter: 240 of them after any letter, so words could hide in them. */
const HAN_FORMS = /[\u{e0100}-\u{e01ef}]/u;

/** The words as they go, with what the eye can't see shown: characters that draw nothing or turn the direction as their number, and long runs of empty lines as how many. The joiner inside an emoji stays. */
export function plainly(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/([\n\t])/)
    .map((part) => (part === "\n" || part === "\t" ? part : undrawn(part, numberOf, (c) => HAN_FORMS.test(c)).replace(/[\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/gu, numberOf)))
    .join("")
    .replace(/(?:^[^\S\n]*\n){4,}/gm, (run) => `[${run.split("\n").length - 1} empty lines]\n`);
}
