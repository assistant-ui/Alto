// How Alto's own components are made, for the assistant: their code (../kit-code.ts), and out of the page's own styles
// the rules their classes have and the values of the kit's tokens, in light and dark.
import type { KitCode } from "../kit-code";

let asked: Promise<KitCode> | undefined;
const all = () =>
  (asked ??= fetch("/kit-code.json")
    .then((answer) => {
      if (!answer.ok) throw new Error("The code of Alto's components couldn't be loaded. Try again.");
      return answer.json() as Promise<KitCode>;
    })
    .catch((e) => ((asked = undefined), Promise.reject(e))));

/** What a component needs is given with it up to this many characters each; a longer one by its name. */
const PART = 12_000;

/** A component's code, or that of a part it needs: its files, its parts' and their CSS. `parts`: what else it needs, which can be read by name. */
export async function readKit(name: string) {
  const code = await all();
  const item = Object.hasOwn(code, name) ? code[name]! : undefined;
  if (!item) throw new Error(`Alto has no component called ${name}.`);
  const files = { ...item.files };
  const given = item.uses.filter((use) => Object.values(code[use]!.files).join("").length <= PART);
  for (const use of given) Object.assign(files, code[use]!.files);
  const parts = [...new Set([...item.uses, ...given.flatMap((use) => code[use]!.uses)])].filter((use) => use !== name && !given.includes(use));
  const css = cssOf(Object.values(files).join("\n"));
  return { name, files, css, tokens: tokensOf([...css.matchAll(/var\((--[\w-]+)/g)].map(([, token]) => token!)), ...(parts.length && { parts }) };
}

/** Whose rules are the kit's tokens: the page's root as it is, in light or dark, never while a setting such as glass is on. */
const ROOT = /^:root(:not\(\[data-theme="light"\]\)|\[data-theme="dark"\])?$/;

/** Every rule of the page's styles, with the media query it is in. */
export function rules(): { rule: CSSStyleRule | CSSKeyframesRule; media: string }[] {
  const found: { rule: CSSStyleRule | CSSKeyframesRule; media: string }[] = [];
  const walk = (list: CSSRuleList, media: string) => {
    for (const rule of list) {
      if (rule instanceof CSSStyleRule || rule instanceof CSSKeyframesRule) found.push({ rule, media });
      else if (rule instanceof CSSImportRule) rule.styleSheet && walk(rule.styleSheet.cssRules, media);
      else if ("cssRules" in rule) walk(rule.cssRules as CSSRuleList, rule instanceof CSSMediaRule ? rule.conditionText : media);
    }
  };
  for (const sheet of document.styleSheets) walk(sheet.cssRules, "");
  return found;
}

/** The rules whose classes are all named in the code. */
function cssOf(code: string): string {
  const named = new Set([...code.matchAll(/["'`]([^"'`\n]*)["'`]/g)].flatMap(([, text]) => text!.split(/[\s${}]+/)));
  const every = rules();
  const css = every.flatMap(({ rule, media }) => {
    // Registry's own glass (styles.css) is no part of a piece.
    if (rule instanceof CSSKeyframesRule || rule.selectorText.includes("[data-glass]")) return [];
    // What stands in brackets, as in :is(.a, .b), is a choice, or a no: it counts only where there is nothing else.
    let outside = rule.selectorText;
    while (/\([^()]*\)/.test(outside)) outside = outside.replace(/\([^()]*\)/g, "");
    const ours = (/\./.test(outside) ? outside : rule.selectorText).split(",").some((one) => {
      const classes = [...one.matchAll(/\.(-?[a-z_][\w-]*)/gi)].map(([, name]) => name!);
      return classes.length > 0 && classes.every((name) => named.has(name));
    });
    return ours ? [media ? `@media ${media} { ${rule.cssText} }` : rule.cssText] : [];
  });
  const text = css.join("\n");
  const moves = every.flatMap(({ rule }) => (rule instanceof CSSKeyframesRule && new RegExp(`animation[^;]*\\b${CSS.escape(rule.name)}\\b`).test(text) ? [rule.cssText] : []));
  return [...css, ...new Set(moves)].join("\n");
}

/** The kit's tokens by name: a value, or one for light and one for dark. */
export function tokensOf(names: readonly string[]): Record<string, string | { light: string; dark: string }> {
  const light = new Map<string, string>();
  const dark = new Map<string, string>();
  for (const { rule, media } of rules()) {
    if (!(rule instanceof CSSStyleRule) || !ROOT.test(rule.selectorText)) continue;
    const inDark = media.includes("dark") || rule.selectorText.startsWith(":root[data-theme=\"dark\"]");
    for (const token of rule.style) if (token.startsWith("--")) (inDark ? dark : light).set(token, rule.style.getPropertyValue(token).trim());
  }
  const value = (token: string, from: (token: string) => string | undefined): string | undefined => from(token)?.replace(/var\((--[\w-]+)\)/g, (own, name: string) => value(name, from) ?? own);
  return Object.fromEntries(
    [...new Set(names)].flatMap((token) => {
      const day = value(token, (name) => light.get(name));
      const night = value(token, (name) => dark.get(name) ?? light.get(name));
      return day === undefined || night === undefined ? [] : [[token, day === night ? day : { light: day, dark: night }]];
    }),
  );
}
