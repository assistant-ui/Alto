import { z } from "zod";
import { columns } from "../../shared/columns.ts";
import { named } from "../../shared/named.ts";
import type { Step } from "../shared/model.ts";

const tracking = /^(?:utm_.+|gclid|dclid|fbclid|msclkid|gbraid|wbraid|mc_cid|mc_eid|igshid|ttclid)$/i;

/** Drop only known tracking keys. Re-serializing the whole URL also changes escapes, repeated keys and bare flags. */
function cleanLink(link: string) {
  const hash = link.indexOf("#");
  const address = hash < 0 ? link : link.slice(0, hash);
  const query = address.indexOf("?");
  if (query < 0) return link;
  const parts = address.slice(query + 1).split("&");
  // URLSearchParams strips one leading "?", so supply it in case the key starts with one.
  const kept = parts.filter((part) => !tracking.test(new URLSearchParams("?" + part).keys().next().value ?? ""));
  if (kept.length === parts.length) return link;
  return address.slice(0, query) + (kept.some(Boolean) ? "?" + kept.join("&") : "") + link.slice(address.length);
}

const selector = String.raw`[\ufe0e\ufe0f]`;
const unicodeBullet = `[•‣◦▪●·]${selector}?`;
const escapable = /[!-/:-@[-`{-~]/.source;
const invisibleMarks = String.raw`\u200b\u2060\p{Bidi_Control}`;
const angleDestination = new RegExp(String.raw`^(?:\\${escapable}|[^\n\\<>${invisibleMarks}])*(?=>)`, "u");
// A Slack label can itself contain URLs. Consume it with the address, even inside square brackets.
const autolink = new RegExp(String.raw`^([^\s\\<>|${invisibleMarks}]+)(?:\|[^<>]*)?>`, "u");

/**
 * Only ASCII brackets can pair up inside a link. Unicode counts ＜ and ＞ as math symbols.
 * ASCII commas and semicolons, bullets, middle dots, em and en dashes and ellipses can occur in paths.
 * Split at these marks only before an HTTP(S) scheme.
 * With /iu, even httpſ:// would match.
 */
const linkMark = new RegExp(
  [
    /[()[\]{}\s<>"“”«»‹›`|＜＞]/u.source,
    `[${invisibleMarks}]`,
    /(?!\p{ASCII})[\p{Ps}\p{Pe}\p{Terminal_Punctuation}]/u.source,
    /['’](?![\p{L}\p{N}])/u.source,
    String.raw`(?:[,;]|${unicodeBullet}|([—–…])\1?)(?=[Hh][Tt][Tt][Pp][Ss]?://)`,
    String.raw`\\(?<escaped>${escapable})?`,
  ].join("|"),
  "gu",
);
const quoteBeforeProse = /’(?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])/u;

function readLink(source: string, index: number, markdown?: "destination" | "label") {
  const text = source.slice(index);
  if (markdown === "destination" && source[index - 1] === "<") {
    const angle = angleDestination.exec(text);
    if (angle) return angle[0];
  }
  const open: string[] = [];
  for (const mark of text.matchAll(linkMark)) {
    if (markdown && mark.groups!.escaped) continue;
    const char = mark[0];
    if (char === "(") open.push(")");
    else if (char === "[") open.push("]");
    else if (char === "{") open.push("}");
    else if (open.pop() !== char) return text.slice(0, mark.index);
  }
  return text;
}

// An escaped ampersand in \&amp; can't start a character reference.
const decodeLink = (link: string) =>
  link.replace(/\\(.)|[^\\]+/g, (part, escaped) => escaped ?? named(part));
// Like micromark, lowercase then uppercase so ẞ, ß and SS share a key.
const referenceKey = (id: string) => id.trim().replace(/\s+/g, " ").toLowerCase().toUpperCase();

/** Backticks stop readLink, but it takes emphasis marks with the URL. Match the closing marks across both parts. */
function wholeLabel(before: string, link: string, after: string) {
  if (!/^[*_~]*`*$/.test(before) || after.length > before.length) return;
  const text = link + after;
  const close = [...before].reverse().join("");
  if (text.endsWith(close)) return text.slice(0, text.length - close.length);
}

function trimLink(link: string, ends: string, target?: string) {
  let length = link.length;
  while (length && ends.includes(link[length - 1]!)) length--;
  if (target === undefined) return link.slice(0, length);
  // A whole label only loses punctuation absent from its own destination.
  return target.length >= length && link.startsWith(target) ? target : link;
}

export function links(text: string): string[] {
  const source = text.trim();
  const found: string[] = [];
  const start = /https?:\/\//gi;
  const labelChar = String.raw`(?:\\.|[^\n\\[\]])`;
  // A reference name or title can run over lines, but not over a blank one.
  const lineBreak = String.raw`\\?\n(?![^\S\n]*\n)`;
  const nameChar = String.raw`(?:${labelChar}|${lineBreak})`;
  const title = ['""', "''", "()"]
    .map(([open, close]) => String.raw`[${open}](?:\\.|${lineBreak}|[^\n\\${open}${close}])*[${close}]`)
    .join("|");
  const address = String.raw`(?:(?<=<)(?:\\.|[^\n\\<>])*>|(?<!<)[^\s<]\S*)`;
  // Only a title can follow the address of a definition. In “[a]: nice site” the second group stays undefined.
  const definition = new RegExp(
    String.raw`^ {0,3}\[(${nameChar}+)\]:[ \t]*(?:\n[ \t]*)?<?(?=${address}((?:[ \t]+(?:${title}))?[ \t]*$)|\S)`,
    "gm",
  );
  const addressAt = (index: number) => decodeLink(readLink(source, index, "destination"));
  const references = new Map<string, string>();
  const destinations = new Set<number>();
  // A definition can follow its uses. The first definition of a name wins.
  for (const match of source.matchAll(definition)) {
    const key = referenceKey(match[1]!);
    const index = match.index + match[0].length;
    // A note like “[a]: https://a.test/a\_b is nice” defines nothing, but its URL is still read as an address.
    destinations.add(index);
    if (match[2] !== undefined && !references.has(key)) references.set(key, addressAt(index));
  }
  // Pairs of backslashes leave the opening bracket unescaped.
  const textStart = new RegExp(String.raw`(?<!\\)(?:\\\\)*(\[${nameChar}*)$`);
  const textEnd = new RegExp(String.raw`^(${nameChar}*)\](?:(\()\s*<?|\[(${nameChar}*)\])?`);
  for (let at = start.exec(source); at; at = start.exec(source)) {
    const before = source.slice(0, at.index);
    const prefix = before.endsWith("<") ? before.slice(0, -1) : before;
    const destination = prefix.trimEnd().endsWith("](") || destinations.has(at.index);
    const label = textStart.exec(before)?.[1];
    const angle = !destination && before.endsWith("<") && autolink.exec(source.slice(at.index));
    const context = destination ? "destination" : label ? "label" : undefined;
    let link = angle ? angle[1]! : readLink(source, at.index, context);
    // Use the original boundaries before escapes and character references shorten the URL.
    const after = at.index + link.length;
    const end = label ? textEnd.exec(source.slice(after)) : null;
    // In [text][] and [text] the text is the name. This also reads the name in the definition itself.
    const target = end?.[2]
      ? addressAt(after + end[0].length)
      : end?.[3]
        ? references.get(referenceKey(end[3]))
        : end && references.get(referenceKey(label!.slice(1) + link + end[1]!));
    const markdown = destination || target != null;
    if (label && !markdown) link = link.split("\\", 1)[0]!;
    if (before.endsWith("‘")) {
      // A bare host ends at the first ’. A path like O’Reilly can contain one.
      const first = link.indexOf("’");
      const close = first >= 0 && !/[/?#]/.test(link.slice(at[0].length, first)) ? first : link.search(quoteBeforeProse);
      if (close >= 0) link = link.slice(0, close);
    }
    start.lastIndex = at.index + (angle ? angle[0].length : link.length);
    const whole =
      label && end && target != null ? wholeLabel(label.slice(1), link, end[1]!) : undefined;
    if (markdown) link = decodeLink(whole ?? link);
    const emphasis = markdown ? /[_~][*]*$/ : /[_~]$/;
    const ends = emphasis.test(before) ? ".,;:!?*…_~" : ".,;:!?*…";
    if (whole && target != null) {
      link = trimLink(cleanLink(link), ends, cleanLink(target));
    } else {
      if (!destination && link !== source && !before.endsWith("<")) link = trimLink(link, ends);
      link = cleanLink(link);
    }
    if (!URL.canParse(link)) continue;
    const url = new URL(link);
    if (!url.username && !url.password) found.push(link);
  }
  return found;
}

const listMarker = String.raw`(?:[-*+]|\d{1,9}[.)])(?:\s{1,4}|$)`;
const listPrefix = new RegExp(String.raw`^\s*(?:${listMarker})+`);
const quoteStart = new RegExp(String.raw`^\s*(?:${listMarker})*>[ \t]?`);
const indentation = (line: string) => columns(/^\s*/.exec(line)![0]);

/** The unchecked tasks, by the line: Markdown read whole would take an indented list for code. */
export function unchecked(text: string): string[] {
  const tasks: string[] = [];
  /** How many quote marks the lines before had, the columns where the text of each list item we are in starts, and the open fence. */
  let quotes = 0;
  let items: number[] = [];
  let fence: { marker: string; indent: number; from: number } | undefined;
  for (const whole of text.split("\n")) {
    let line = whole;
    let depth = 0;
    // "  >" continues the quote in "- >". Another "- >" starts a new one.
    for (let mark; depth < quotes && (mark = /^\s*>[ \t]?/.exec(line)); depth++) line = line.slice(mark[0].length);
    if (depth !== quotes) {
      quotes = depth;
      items = [];
      fence = undefined;
    }
    if (!line.trim()) continue;
    if (fence) {
      const indent = indentation(line);
      // Another item left of the fence's ends it. The code itself, and its closing fence, people also leave at the margin.
      if (indent < fence.indent && listPrefix.test(line)) fence = undefined;
      else {
        const marker = /^\s*(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
        // Four extra spaces make even a closing fence literal.
        if (marker?.startsWith(fence.marker) && indent - fence.from < 4) fence = undefined;
        continue;
      }
    }
    for (let mark; (mark = quoteStart.exec(line)); quotes++) {
      line = line.slice(mark[0].length);
      items = [];
    }
    const indent = indentation(line);
    const list = listPrefix.exec(line)?.[0];
    items = items.filter((start) => start <= indent);
    if (list) items.push(columns(list));
    const content = line.slice(list?.length ?? 0);
    const marker = /^\s*(`{3,}(?=[^`]*$)|~{3,})/.exec(content)?.[1];
    if (marker) {
      // A fence on a line of its own, four or more columns in from what holds it, closes as deep as it opened.
      const holds = items.at(-1) ?? 0;
      fence = { marker, indent: holds, from: !list && indent - holds >= 4 ? indent : holds };
    } else if (list) {
      const item = /^\s*\[\s\]\s+(.+)$/.exec(content)?.[1].trim();
      if (item) tasks.push((taskDate.exec(list)?.[0] ?? "") + item);
    }
  }
  return tasks;
}

const hyphenChars = String.raw`\u2010\u2011-`;
// Japanese and Chinese put no space before a number, nor Korean its particle after one: a letter of theirs, with its mark,
// is not part of the same word. A letter of another script is (“v2”, “A4”).
const cjk = String.raw`(?=\p{L})[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Hangul}]`;
const wordLetter = String.raw`(?!${cjk})\p{L}`;
const wordChar = String.raw`(?:${wordLetter}|(?<!${cjk})\p{M}|[\p{N}_])`;
const priceSign = `[+−${hyphenChars}]`;
const currencySymbol = String.raw`(?:(?<!${wordLetter}|[\p{N}_])[A-Z]{1,3})?\p{Sc}`;
const fractions = "¼½¾⅐⅑⅒⅓⅔⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞";
const digit = String.raw`[\d${fractions}]`;

// A list's markers at the start of an item. In doubt a marker stays: a number left in is a nuisance, a day taken out is wrong.
const month =
  String.raw`(?:Jan(?:uar)?|Jän(?:ner)?|Feb(?:ruar)?|März?|Mrz|Apr(?:il)?|Mai|Juni?|Juli?|Aug(?:ust)?|Sept?(?:ember)?|Okt(?:ober)?|Nov(?:ember)?|Dez(?:ember)?|January|February|Mar(?:ch)?|May|June|July|Oct(?:ober)?|Dec(?:ember)?)(?![\p{L}\p{N}-])`;
/** The ">" quotes a list in "> 1. Bread" and compares values in "> 1.5 kg", ">= -5" and "> €5". */
const magnitude = String.raw`(?!\d+[.)]\s)(?:${currencySymbol}\s*${priceSign}?)?\.?${digit}`;
const signed = String.raw`(?:${priceSign}|–)\s*${magnitude}`;
const comparison = String.raw`=?\s*(?:${signed}|${magnitude})`;
const quoteMarker = String.raw`>(?!${comparison})`;
const checkbox = String.raw`(?:\[[\sxX]\](?=\s|$)|[☐☑☒]${selector}?)`;
const day = String.raw`(?:0?[1-9]|[12]\d|3[01])`;
const monthNumber = String.raw`(?:0?[1-9]|1[0-2])`;
const dottedMonth = String.raw`\.\s+${monthNumber}\.\s+`;
const fullDate = String.raw`(?:\d{4}${dottedMonth}${day}|${day}${dottedMonth}\d{4})(?![\p{L}\p{N}])`;
// In "1. 5. 12. 2026" and "1. 5. Oktober", the third number or the month name makes "1." a list marker.
const dottedDate = String.raw`(?:${fullDate}|${day}${dottedMonth}(?!\s|\d+\.\s|${month}))`;
// "1. 2. [ ]" can be a nested list. Keep the date before a checkbox only with a year or a day above 12.
const taskDateEnd = String.raw`(?:[-*+]\s+)?$`;
const taskDate = new RegExp(
  String.raw`(?<!\S)(?!${monthNumber}${dottedMonth}${taskDateEnd})${dottedDate}\.?\s*(?=${taskDateEnd})`,
  "iu",
);
const numberMarker = String.raw`(?:(?!${dottedDate})\d+\.(?!\s+${month})|\d+\))(?=\s+\S)`;
const marker = new RegExp(
  String.raw`^(?:(?<box>${checkbox})|(?<quote>${quoteMarker})|(?<number>${numberMarker})|[-*+–](?=\s|$)|${unicodeBullet})\s*`,
  "iu",
);
const signedValue = new RegExp(`^${signed}`, "iu");
const taskOrQuote = new RegExp(`^(?:${checkbox}|${quoteMarker})`, "iu");

function readMarkers(item: string) {
  const start = item.trimStart();
  let text = start;
  let bullet = false;
  let listNumber: string | undefined;
  let unnumbered: string | undefined;
  for (let match; (match = marker.exec(text)); ) {
    const { box, quote, number } = match.groups!;
    const rest = text.slice(match[0].length);
    if (box) return { text: rest, listNumber };
    if (number) {
      if (listNumber) break;
      if (number.endsWith(".")) {
        // In "- 24. Gifts" the bullet already marks the line. A quote or checkbox can start a nested list.
        if (bullet && !taskOrQuote.test(rest)) break;
        unnumbered = text;
      }
      listNumber = number;
    } else {
      if (text !== start && signedValue.test(text)) break;
      bullet = !quote;
    }
    text = rest;
  }
  return { text, listNumber, unnumbered };
}

export function withoutMarkers(items: string[]) {
  const lines = items.map(readMarkers);
  // One number alone ("1. FC Köln") or a few among other lines ("5. Etage links") say something themselves.
  const count = lines.filter((line) => line.listNumber?.endsWith(".")).length;
  const isList = count > 1 && count * 2 >= items.length;
  return lines.map(({ text, unnumbered }) => (isList ? text : unnumbered ?? text));
}

/**
 * "1,5", "1,200" and "1.234,56": digits with commas that can be one number. "1,2,3" and "2,3.50" can't, so they are a list.
 * A Chinese or Japanese keyboard's "，" and full-width digits count the same. "、" and "،" only ever separate items.
 * Where digits have both "," and "，" between them, "，" separates the items and "," belongs to the numbers.
 */
const oneNumber = /^(?:[\d０-９]+[,，][\d０-９]+|[\d０-９]{1,3}(?:[,，][\d０-９]{3})+(?:\.[\d０-９]+)?|[\d０-９]{1,3}(?:\.[\d０-９]{3})+[,，][\d０-９]+)$/;
export function splitCommas(text: string) {
  const parts = [""];
  for (const chunk of text.split(/([\d０-９]+(?:[.,，][\d０-９]+)*)/)) {
    const pieces = chunk.includes(",") ? chunk.split("，") : [chunk];
    const [first, ...rest] = pieces.flatMap((piece) => (oneNumber.test(piece) ? [piece] : piece.split(/[,，、､،\n]/)));
    parts[parts.length - 1] += first;
    for (const part of rest) parts.push(part);
  }
  return parts;
}

/**
 * Numbers are copied as they are written, whole: with their . and , (which is the decimal one depends on the language),
 * sign, currency or %, and dates, times, ranges and phone numbers in one piece. Half of one looks like another number.
 */
const groupSpaces = String.raw`\u00a0\u2009\u202f`;
const spaceChars = ` ${groupSpaces}`;
const space = `[${spaceChars}]`;
const rangeDash = `[–${hyphenChars}]`;
// An en dash makes “-10–-5” a range. “10--5” can be subtraction.
const rangeSeparator = `(?:–${priceSign}|${rangeDash})`;
const dateStart = String.raw`\d{4}[${hyphenChars}]\d{2}[${hyphenChars}]`;
const isoDate = String.raw`${dateStart}\d{2}`;
const dayAndMonth = `(?:${monthNumber}/${day}|${day}/${monthNumber})`;
const yearLastDate = String.raw`(?:${dayAndMonth}/(?:\d{4}|\d{2})|${day}\.${monthNumber}\.\d{4})`;
const listDate = String.raw`(?:${isoDate}|\d{4}/${monthNumber}/${day}|${yearLastDate})`;
const hours = String.raw`(?:[01]?\d|2[0-3])`;
const minutes = String.raw`[0-5]\d`;
const minutesAndSeconds = String.raw`${minutes}(?::[0-5]\d(?:[.,]\d+)?)?`;
const bareTime = `${hours}:${minutes}`;
const listTime = `${hours}:${minutesAndSeconds}`;
const timeRange = `${listTime}${space}*${rangeDash}${space}*${bareTime}`;
// In “€100 200⅜€”, backing up over the fraction would join the two prices as “€100 200”.
const groupEnd = `[${fractions}]?(?!${digit})`;
// A plus right after a number (its last digit, %, ‰ or currency symbol, or a bracket that holds one number and no
// more: “(2)”, “(5%)”, “(€5)”) adds two numbers (“3%+4%”, “5€+3€”, “(2)+3”): it begins neither a signed number nor a
// phone number. After “1)” or “(Room 12)” it may.
const notAdding = String.raw`(?<![\d%‰\p{Sc}]|\(${priceSign}?\p{Sc}?${space}?\d[\d.,'${spaceChars}]*[%‰\p{Sc}]?\))`;
// Phone numbers: “+44 20 7946 0958”, “(030) 123 4567”, “030 123 4567” and “555-123-4567”.
const phoneSeparator = `[${spaceChars}()./${hyphenChars}]`;
const localSeparator = `[${spaceChars}${hyphenChars}]`;
// In “045 2026-12-29” a date follows the number. “0151 2345-67-89” is a phone number: there is no month 67.
const yearFirstDate = String.raw`(?:19|20)\d{2}(?:[${hyphenChars}]${monthNumber}[${hyphenChars}]|/${monthNumber}/)${day}(?!\d)`;
// A phone number ends before a full date, as in “030 123 4567 2026-12-29” and “(555) 123-4567 12/29/26”.
const notDate = String.raw`(?!${space}{1,2}(?:${yearFirstDate}|${yearLastDate}(?!\d)))`;
const phones = [
  String.raw`\+\d(?:${notDate}${phoneSeparator}{0,2}\d){6,14}`,
  String.raw`\(\d{2,5}\)${notDate}${space}?\d{2,}(?:${notDate}${localSeparator}\d{2,})*`,
  String.raw`0\d{2,4}${notDate}${space}\d{3,}(?:${notDate}${localSeparator}\d{2,})*`,
  String.raw`(?:1[${hyphenChars}])?\d{3}[${hyphenChars}]\d{3}[${hyphenChars}]\d{4}`,
];
// After a number with its unit, a − or + takes away or adds (“100円−30円”); after other words it is a sign (“3月売上−10%”).
// The unit shows by itself where the same letters or symbols follow both numbers (“1200株−300株”, “50㎡−30㎡”). Each use
// names its group: a name may be in an expression once. The least are taken, so “1万株−3000株” is two numbers of 株.
const tenThousands = "[十百千万萬億亿兆십백천만억조]";
// What ends the letters there goes between values instead: a slash, or “and” (“10℃/−3℃/5℃”, “5と−3と2”).
const listing = "[/とやのはがをにもへで和与與及或과와및]";
const notSameUnit = (name: string) =>
  String.raw`(?!(?<=\p{N}[%‰]?${space}?${tenThousands}{0,3}${space}?(?<${name}>[\p{L}\p{M}°℃℉′″²³\u3300-\u33ff/]{1,8}?))(?<!${listing})[−+]` +
  String.raw`(?:${currencySymbol}${space}?)?\p{N}[\p{N}.,/'’${groupSpaces}]*[%‰]?${space}?${tenThousands}{0,3}${space}?\k<${name}>)`;
// Else (“100円−30”, “10個−3本”) by these, the common ones.
const units = [
  "[°℃℉′″\\u3300-\\u33ff]",
  "円|圓|圆|[美欧歐日港]?元|人民[币幣]|块|塊|銭|ドル|ユーロ|ウォン|원|엔|달러|유로|위안",
  "[個个箇つ件本枚冊册台臺人名位匹頭头羽杯箱袋回次倍点點度階层層歳才岁歲条條张張只隻双雙瓶套组組包皿足着軒社店席割号號章行字票]|ページ|ポイント|パーセント|セット",
  "[株部通戸户戶粒份辆輛家棵颗顆朵根座幅架艘篇首节節句项項种種封股盒桶束串滴笔筆把盏盞顶頂亩畝碗盘盤片口群对對番缶錠膳脚基機玉曲語棟室門门話巻問发発両面班例间間支届幢栋页场課课桌趟遍顿]|[ヶヵケかカ箇個]所|世帯|種類|文字|ケース|パック|ダース|(?:キロ)?カロリー|公[顷頃]|ヘクタール|ワット|ボルト|カラット|クラス|チーム|グループ|区画|号室|人[次份]|车次|千瓦",
  "개|명|인분|살|세|마리|대|권|장|병|잔|번|회|배|점|도|층|건|쪽|페이지|포인트|퍼센트",
  "켤레|송이|그루|부|통|벌|채|척|곡|편|줄|칸|판|알|톨|다발|묶음|상자|박스|봉지|캔|팩|세트|쌍|자루|글자|가지|종|군데|개소|가구|세대|주년|그릇|조각|포기|컵|방울|모금|칼로리|석|표|승|패|인|단어|문장|종류|곳|호실|골|근|모|스푼|돈|헥타르|와트|볼트",
  "[年月日時时分秒週周天泊]|[年日時分秒週]間|[ヶヵケかカ箇個个]月間?|小[时時]|分[钟鐘]|星期|년|월|일|시|시간|분|초|주|주일|[일주년]간|개월|달|박",
  "(?:キロ|センチ|ミリ|平方)?メートル|(?:キロ|ミリ)?グラム|(?:ミリ)?リットル|キロ|センチ|ミリ|トン|坪|畳|[公千厘毫平]?米|平方米|公[里斤]|千?克|斤|吨|噸|毫?升",
  "(?:킬로|센티|밀리|제곱)?미터|(?:킬로|밀리)?그램|(?:밀리)?리터|킬로|톤|평",
].join("|");
const notUnit = String.raw`(?<!\p{N}${space}?(?:${tenThousands}{0,3}${space}?(?:${units})|${tenThousands}{1,3}))`;
// A plus there is a phone number's only where its groups show (“2026年+81 3-1234-5678”).
const phone = String.raw`${notAdding}${notSameUnit("ofPhone")}(?:${notUnit}|(?=\+\d{1,3}[^\d\p{L}]?[\p{Zs}(${hyphenChars}]))${phones[0]}(?!\d)|${phones[1]}|(?<!${wordLetter}|[\p{N}_.]|\d,)(?:${phones[2]}|${phones[3]}(?=,\d))`;
const wholePhone = new RegExp(`^(?:${phones.join("|")})$`);
// Where one ends: before a last group that is an amount by the % or currency after it (“+49 30 1234567 5 €”, “… 12,50 €”,
// “… 1 200 €”). A comma after a long group is the next value of a list, not a decimal. “+49 30 1234567 12/29” takes in the
// whole date after it, which goes as one.
const lastGroup = new RegExp(String.raw`(?:${space}{1,2}${dayAndMonth}|${phoneSeparator}*\d+\)?)$`);
const startsWithSpace = new RegExp(`^${space}`);
const startsWithDay = new RegExp(String.raw`^${space}{1,2}${dayAndMonth}(?![\d/])`);
const endsInPairs = /\b\d{2}\D+\d{2}$/;
const endsInThrees = /\b\d{3}\D+\d{3}$/;
const amountAhead = new RegExp(
  String.raw`^${phoneSeparator}*(?:\d{1,3}(?:${space}\d{3})+|\d{1,3},\d{2}(?!\d)|\d+)(?:\.\d+)*${groupEnd}${space}?[%‰\p{Sc}](?!${space}?${priceSign}?\d)`,
  "u",
);
const numberStart = String.raw`(?<!${wordChar}|\d[.,])`;
// Only common proper fractions join a whole number, so “365 24/7” and “10 9/10” each give two items.
const properFractions = [2, 3, 4, 5, 6, 8, 16]
  .map((denominator) => {
    const numerators = Array.from({ length: denominator - 1 }, (_, i) => i + 1);
    return String.raw`(?:${numerators.join("|")})[/\u2044]${denominator}`;
  })
  .join("|");
// A second slash keeps the date in “12 2/3/2026” separate from the 12.
const mixedDigits = String.raw`\d+\p{Zs}+(?:${properFractions})(?![\d/\u2044])`;
const mixed = numberStart + mixedDigits;
const firstDigits = String.raw`(?:${mixed}|(?:(?<![\p{L}\p{N}.])\.)?${numberStart}${digit}+)`;
const exponent = String.raw`[eE]${priceSign}?\d+`;
const endsInExponent = new RegExp(`${exponent}$`);
const numberSuffix = String.raw`(?:${exponent}|,${rangeDash}{1,2}(?![\p{L}\p{N}]))?`;
// Leave a following area code with “030 123 4567”, while still accepting “€1 000 000”.
const areaCode = String.raw`0[1-9]\d${space}(?!${yearFirstDate})(?:\d{3}${localSeparator})?\d{4}`;
// The fraction belongs to “1–2 1/2”, but stands alone after a date or phone number like “2026-02-12” or “555-123-4567”.
const rangeEnd = String.raw`(?:${exponent})?${rangeSeparator}(?:(?<!\d${rangeDash}\d+${rangeDash})${mixed}|\.?${digit}+)`;
const numberTail = (withRanges: boolean) =>
  String.raw`(?:${withRanges ? `${rangeEnd}|` : ""}[.,:/\u2044'’]${digit}+|[${groupSpaces}](?!${areaCode})\d{3}${groupEnd})*${numberSuffix}`;
const numberEnd = numberTail(true);
const plain = `${firstDigits}${numberEnd}`;
// A sign doesn't follow a word, nor a hyphen a Japanese, Chinese or Korean letter, which it can join to a number (“コロナ-19”). A plus is none either after another plus or a bracket (“C++11”), or where it adds (notAdding).
const amountSign = (name: string) => String.raw`(?:${notSameUnit(name)}(?:(?<!${wordLetter}|[\p{N}_])${notUnit}−|(?<![\p{L}\p{N}_])[${hyphenChars}]|(?<!${wordLetter}|[\p{N}_+)])${notUnit}${notAdding}\+))?`;
const percentSuffix = String.raw`${space}?(?<unit>[%‰])(?:${rangeSeparator}${plain}${space}?\k<unit>)?(?!\d)`;
const amount = `${amountSign("ofAmount")}${plain}(?:${percentSuffix})?`;
const amounts = new RegExp(String.raw`${amount}(?![\ufe0f\u20e3])`, "gu");
// Whichever begins first, after taking prices out of the text.
const phoneOrAmount = new RegExp(`(?<phone>${phone})|${amounts.source}`, "gu");
const phoneAt = new RegExp(phone, "uy");
const phoneHyphen = new RegExp(`[${hyphenChars}]`);
const negativeStart = new RegExp(`^(?:${currencySymbol}${space}?)?[−${hyphenChars}]`, "u");
const amountMark = new RegExp(String.raw`[%‰\p{Sc}${fractions}]|${exponent}$|${mixed}$`, "u");
// Cents distinguish “+1.234.567,89” and “+1 234 567,50” from phone numbers.
const withCents = new RegExp(String.raw`^\+(?:[\d.]+[.,]|\d{1,3}(?:[${groupSpaces}]\d{3})+,)\d{1,2}$`);
const centsAfter = new RegExp(String.raw`^,\d{1,2}(?![.,:${spaceChars}]?\d)`);
const offset = String.raw`(?:[Zz]|[+${hyphenChars}](?:[01]\d|2[0-3])(?::?[0-5]\d)?)`;
// A comma after hh:mm:ss starts a fractional second only where a zone follows. Else the next value of a list comes after it.
const timestamp = new RegExp(
  String.raw`(${wordChar})?(${isoDate})[Tt]((?:${wordLetter}|[\p{M}\p{N}_+${hyphenChars}]|[:.]+(?=\w)|(?<=:\d\d:\d\d),(?!${dateStart})(?=\d+${offset}(?!${wordLetter}|\p{N})))*)`,
  "gu",
);
const isoTime = new RegExp(String.raw`^(?:[01]\d|2[0-3]):${minutesAndSeconds}${offset}?$`);

// A range can take the country code in “12–+49 30 1234567”. Check at the plus in the original text.
function phoneInRange(text: string, at: number, range: string) {
  if (negativeStart.test(range)) return;
  for (let dash = range.indexOf("–+"); dash >= 0; dash = range.indexOf("–+", dash + 2)) {
    phoneAt.lastIndex = at + dash + 1;
    const candidate = phoneAt.exec(text);
    if (!candidate) continue;
    if (phoneHyphen.test(candidate[0]) || !amountMark.test(range)) return candidate;
    // In “€12–+49 30 1234567” the phone continues past the price. In “€1 200–+1 000 000 5 €” another price follows.
    const end = at + range.length;
    if (phoneAt.lastIndex > end && !amountAhead.test(text.slice(end))) return candidate;
  }
}

// Check the whole amount so the middle comma in “1,234–2,345–3,456” stays with its digits.
const rangeNumber = firstDigits + numberTail(false);
const numericRange = new RegExp(
  String.raw`^[^\d${fractions}]*${rangeNumber}${rangeSeparator}${rangeNumber}[^\d${fractions}]*$`,
  "u",
);
const hasRangeDash = new RegExp(rangeDash);
function rangeList(value: string) {
  if (!value.includes(",") || !hasRangeDash.test(value)) return value;
  const items = value.split(",");
  return items.every((item) => numericRange.test(item)) ? items : value;
}

// Phone numbers first, then amounts in what is left: an amount is never read out of half a phone number, nor into one.
function phonesAndAmounts(text: string) {
  const found: [at: number, value: string][] = [];
  let rest = text;
  let start = 0;
  function collectAmounts(end: number) {
    for (const match of rest.slice(start, end).matchAll(amounts)) found.push([start + match.index, match[0]]);
  }
  // A comma after a phone number or an exponent separates values even without a space, as in “030 123 4567,1e5,2e3”.
  function splitAtComma() {
    const end = start + phoneOrAmount.lastIndex;
    if (text[end] !== ",") return;
    collectAmounts(end);
    start = end + 1;
    phoneOrAmount.lastIndex = 0;
  }
  phoneOrAmount.lastIndex = 0;
  for (let match; (match = phoneOrAmount.exec(text.slice(start))); ) {
    if (!match.groups!.phone) {
      const candidate = phoneInRange(match.input, match.index, match[0]);
      if (!candidate) {
        if (endsInExponent.test(match[0])) splitAtComma();
        continue;
      }
      match = candidate;
    }
    const at = start + match.index;
    // What is no phone number after all is read again from its second character on, for one inside it.
    phoneOrAmount.lastIndex = match.index + 1;
    if (withCents.test(match[0] + (centsAfter.exec(text.slice(at + match[0].length))?.[0] ?? ""))) continue;
    let value = match[0];
    for (let last; value && (last = lastGroup.exec(value)); ) {
      const before = value.slice(0, last.index);
      const digits = before.replace(/\D/g, "").length;
      const fits = digits > 6 && wholePhone.test(before);
      // Its last group is an amount: “+1 234 567 €” is one as a whole, “030 123 4567 €” stays a phone number.
      if (amountAhead.test(text.slice(at + last.index))) value = fits ? before : value[0] === "+" ? "" : value;
      else if (fits) {
        const after = text.slice(at + value.length);
        // In “030 1234567 12/29” a date follows. “(0511) 12 34 56/57” and “… 12 34 11/12” can end in an extension.
        const dayAhead = startsWithDay.test(text.slice(at + last.index)) && !endsInPairs.test(before + last[0].replace(/\/.*/, ""));
        if (/^[.:]\d/.test(after) || dayAhead) value = before;
        else if (/^,\d/.test(after) && /^(?:0|[1-9]\d{0,2})$/.test(last[0].replace(/\D/g, ""))) {
          // Keep the first two pairs together (“+380 44 123 45 67,42”). After ten digits ending in pairs,
          // a space can start an amount (“… 56 78 12,50”). In “+34 612 345 678,42” the phone still needs
          // its last three digits, unless a currency or percent sign makes the amount clear (“678,5 €”).
          const decimalComma = endsInPairs.test(value)
            ? digits >= 10 && endsInPairs.test(before) && startsWithSpace.test(last[0])
            : digits >= 10 || !endsInThrees.test(value) || amountAhead.test(after.slice(1));
          if (decimalComma) value = before;
        }
      }
      if (value !== before) break;
    }
    if (!value) continue;
    found.push([at, value]);
    phoneOrAmount.lastIndex = match.index + value.length;
    // Where it stood, a word stands for the amounts: a − after it is no sign.
    rest = rest.slice(0, at) + "x".repeat(value.length) + rest.slice(at + value.length);
    splitAtComma();
  }
  collectAmounts(rest.length);
  return found.sort((a, b) => a[0] - b[0]).flatMap(([, value]) => rangeList(value));
}

// A fraction on each side makes the comma a separator in “1/2,3/4”. In “1/2,000” it can still group digits.
const listFraction = String.raw`(?:\d+[/\u2044]\d+|\d*[${fractions}])`;
const commaGroups = String.raw`\d{1,3}(?:,\d{3})+`;
// A decimal point on each side rules out “1.234,56” and “1,234.56”. Don't take part of a dotted version or address.
const listDecimal = String.raw`(?:${commaGroups}|\d*)\.\d+`;
const listComma = new RegExp(
  String.raw`(?<=(?<!\d[.:/]?)(?:${listDate}|${timeRange})),` +
    String.raw`|,(?=(?:${listDate}|${listTime})(?![.:/]?\d))` +
    String.raw`|(?<=(?<!${wordChar}|\d[.:/\u2044])${listDecimal}),(?=${listDecimal}(?![.:/\u2044]?\d))` +
    String.raw`|(?<=(?<!\d[.:/\u2044]?)${listFraction}),(?=${listFraction}(?![.:/\u2044]?\d)|${mixedDigits})`,
  "u",
);

// Advance the currency and number cursors together. Only the next mark can be a suffix.
const currencies = String.raw`(?:${currencySymbol}|(?<!\p{L})(?:Rs\.?|INR|PKR|NPR|LKR|BDT|CHF|JPY|CNY|RMB|KRW)(?!\p{L}))`;
const currencyMarks = new RegExp(currencies, "gu");
const priceStart = new RegExp(
  String.raw`${amountSign("ofPrice")}(?:(?<prefix>${currencies})${space}?${priceSign}?|(?<!${wordChar}))(?=\.?${digit})`,
  "gu",
);
const priceSuffix = new RegExp(String.raw`${space}?${currencies}(?!\d)`, "uy");
const nextPrice = new RegExp(String.raw`${space}\d`, "uy");
const priceDash = new RegExp(rangeSeparator, "uy");
const cents = new RegExp(String.raw`(?:[.,]\d{1,2}(?!\d)|[${fractions}])?${numberSuffix}`, "uy");
function priceReader(currency: RegExp, extra = "") {
  const groups = String.raw`\d{1,3}(?:(?:\.\d{3})+|(?:${space}\d{3})+)`;
  const forms = [extra, commaGroups, groups, mixedDigits, String.raw`\d+[/\u2044]\d+(?![.,]\d)|\.?${digit}+`];
  const digits = new RegExp(String.raw`(?:${forms.filter(Boolean).join("|")})(?!\d)`, "uy");
  function read(text: string, at: number) {
    digits.lastIndex = at;
    const whole = digits.exec(text)?.[0];
    if (!whole) return;
    cents.lastIndex = digits.lastIndex;
    // A grouping mark cannot double as the decimal mark.
    if (!whole.includes(text[digits.lastIndex])) cents.test(text);
    return { whole, end: cents.lastIndex };
  }
  return { currency, read };
}
const priceReaders = [
  priceReader(/^(?:₹|₨|৳|Rs\.?|INR|PKR|NPR|LKR|BDT)$/, String.raw`\d{1,2}(?:,\d{2})+,\d{3}`),
  priceReader(/^(?:[¥￥₩]|JPY|CNY|RMB|KRW)$/, String.raw`\d{1,4}(?:,\d{4})+`),
  priceReader(/^(?:₣|CHF)$/, String.raw`\d{1,3}(?:['’]\d{3})+`),
  priceReader(/./),
];

function prices(text: string, found: string[]) {
  let start = 0;
  currencyMarks.lastIndex = priceStart.lastIndex = 0;
  let mark = currencyMarks.exec(text);
  scan: for (let match; mark && (match = priceStart.exec(text)); ) {
    const prefix = match.groups!.prefix;
    const at = priceStart.lastIndex;
    while (mark && mark.index < match.index) mark = currencyMarks.exec(text);
    if (!mark) break;
    const symbol = prefix || mark[0];
    const { read } = priceReaders.find(({ currency }) => currency.test(symbol))!;
    const first = read(text, at)!;
    let next = first.end;
    priceStart.lastIndex = at + first.whole.length;
    priceDash.lastIndex = next;
    while (priceDash.test(text)) {
      const right = priceDash.lastIndex;
      const second = read(text, right);
      if (!second) break;
      // “2026-12 200 €” starts with a month. In “€5–10 200” the 200 stands alone.
      const head = second.whole.split(" ")[0];
      if (!prefix && /^(19|20)\d\d$/.test(first.whole) && /^(0[1-9]|1[0-2]) [1-9]/.test(second.whole)) {
        priceStart.lastIndex = right + head.length;
        continue scan;
      }
      if (prefix && head !== second.whole && !first.whole.includes(" ") && head.length >= first.whole.length) {
        next = right + head.length;
        break;
      }
      if (text[next + 1] === "+" && phoneInRange(text, match.index, text.slice(match.index, second.end))) break;
      next = second.end;
      // Prefer two complete ranges in “€10–20,30–40 €”. Grouping commas are already in the whole part.
      const wholeEnd = right + second.whole.length;
      priceStart.lastIndex = wholeEnd;
      priceDash.lastIndex = next;
      if (text[wholeEnd] === "," && next > wholeEnd && priceDash.test(text)) {
        next = wholeEnd;
        priceStart.lastIndex = wholeEnd + 1;
        break;
      }
      priceDash.lastIndex = next;
    }
    priceSuffix.lastIndex = next;
    const suffix = priceSuffix.test(text);
    if (!prefix && !suffix) continue;
    // In “€100 200€” each group has a mark. In “€1 200 € 3 400” the second mark starts a price.
    nextPrice.lastIndex = priceSuffix.lastIndex;
    const gap = first.whole.lastIndexOf(" ");
    if (prefix && suffix && gap > 0 && next === at + first.whole.length && !nextPrice.test(text)) next = at + gap;
    const end = prefix ? next : priceSuffix.lastIndex;
    if (match.index > start) found.push(...phonesAndAmounts(text.slice(start, match.index)));
    found.push(text.slice(match.index, end));
    start = priceStart.lastIndex = end;
  }
  if (start < text.length) found.push(...phonesAndAmounts(text.slice(start)));
}

// A group of three after the comma can continue a scale (“1:10,000,000”). In “9:30,1,200” the 1 starts a new amount.
const groupedAfterTime = String.raw`(?:\d{1,3}[${spaceChars}.'’]|\d{1,2},)\d{3}(?!\d)`;
// With one digit, three digits or 60 to 99 after the colon, “1:2,500,000”, “1:250,000” and “1:63,360” can't be times.
const groupedScale = String.raw`1:(?:\d|[6-9]\d|[1-9]\d\d)(?:,\d{3})+`;
// Don't split before a whole “,000”: it stays with the scale in “1:10,000,000,5 €” and “1:2,500,000 200 €”.
// In “1:50,000 12345”, the zeros belong to the scale even though “000 12345” fits the local phone pattern.
const amountAfterTime = new RegExp(
  String.raw`(?!,000(?!\d))(?<=(?<!\d[.:/]?)(?:${bareTime}(?:,000)*|${groupedScale})),` +
    String.raw`(?=(?!000)${phones[2]}|${phones[3]}(?!\d)|\d+(?:[.,]\d+)?${exponent}|` +
    String.raw`${groupedAfterTime}|${digit}+${numberEnd}${space}?[%‰\p{Sc}](?!\d))`,
  "u",
);

// The same between timestamps. Even a malformed timestamp can otherwise give us its minutes or offset.
function numbers(text: string) {
  const found: string[] = [];
  let start = 0;
  // Split dates and times first so a later price can't split the lap time in “1:23,45,29.12.2026,5 €”.
  function collect(end: number) {
    for (const item of text.slice(start, end).split(listComma)) {
      for (const part of item.split(amountAfterTime)) prices(part, found);
    }
  }
  for (const match of text.matchAll(timestamp)) {
    const [value, prefix, date, time] = match;
    collect(match.index);
    if (!prefix && z.regexes.date.test(date.replace(/\D/g, "-")) && isoTime.test(time)) found.push(value);
    start = match.index + value.length;
  }
  collect(text.length);
  return found;
}

/**
 * The marks that belong to the letter or number before them ("हि" is ह with a vowel sign). The two selectors, U+FE0E
 * (as text) and U+FE0F (as emoji), are none of them: they say how the symbol before them is drawn ("☎︎", "❤️", "1️⃣").
 */
const marks = String.raw`(?:(?!${selector})\p{M})*`;
/** One letter or number, or one of `also`, with its marks: what emails, tags and mentions are made of. */
const letter = (also = "") => String.raw`[\p{L}\p{N}${also}]${marks}`;
/** Not right after a letter: a tag or mention begins a word. After an emoji it does. */
const notAfter = (also: string) => String.raw`(?<!${letter(also)})`;
// Don't restart after @ or a stray mark, even across an apostrophe. A selector after a symbol (☎︎, ❤️, 1️⃣) belongs to the symbol.
const emailStart = String.raw`(?:(?<![\p{L}\p{M}\p{N}._%+@-]['’]?)|(?<=[\p{Emoji}\p{S}]${selector}\u20e3?['’]?))`;
const emailPart = String.raw`(?:${letter()}|[_%+-]|\.(?![.@]))+`;
const emailLocal = String.raw`${emailStart}(?!\.)${emailPart}(?:['’]${emailPart})*`;
const punycodePrefix = "[Xx][Nn]--";
const emailSuffix = String.raw`(?:(?!${punycodePrefix})(?:\p{L}${marks}){2,}|${punycodePrefix}[A-Za-z0-9-]*[A-Za-z0-9])`;
const domainLabel = String.raw`${letter()}(?:-*${letter()})*`;
const domainPrefix = String.raw`(?:${domainLabel}\.)+`;
// Periods, Markdown underscores and trailing dashes can end an address or mention. Look past them so
// good.co..bad.com, good.co-.com and good.co.-bad.com never yield just good.co.
const domainEnd = String.raw`(?!_*(?:\.+_*)?(?:-[._-]*)?[\p{L}\p{M}\p{N}@])`;
// The space that Japanese, Chinese and Korean leave out around an ASCII address: after the letters before it, and before
// those after it. Where the letters can be part of the address (“kim영희a@…”, “홍길동2@…”, “….com日本.jp”) there is none.
const cjkLetters = String.raw`(?:${cjk}${marks})+`;
const asciiLocal = String.raw`[A-Za-z][\w.%+'’-]*@`;
const domainGoesOn = String.raw`[\p{L}\p{M}\p{N}._-]*\.[\p{L}\p{N}]`;
const addressThenLetters = new RegExp(
  String.raw`@[A-Za-z0-9][\w.-]*\.[A-Za-z]{2,}(?=${cjk})(?:(?=${cjkLetters}${asciiLocal})|(?!${domainGoesOn}))`,
  "gu",
);
const lettersThenAddress = new RegExp(
  String.raw`${emailStart}${cjkLetters}(?=${asciiLocal}[\w.-]+(?![\p{L}\p{M}\p{N}@.-]))`,
  "gu",
);
const mentionName = String.raw`${notAfter("_.@/")}@${letter("_")}(?:[.-]*${letter("_")})*`;
// A plain name can precede another @, but never take just the name from a malformed dotted host.
const mentionEnd = String.raw`(?![.-]*${letter("_")})(?!\p{M})(?!@[\p{L}\p{M}\p{N}_-]*\.)`;
// A dash can separate two mentions even when the first has a host.
const mentionHostEnd = `(?:${domainEnd}|(?=-+@${letter("_")}))`;
const patterns = {
  emails: new RegExp(`${emailLocal}@${domainPrefix}${emailSuffix}${domainEnd}`, "gu"),
  tags: new RegExp(String.raw`${notAfter("_&/#?=")}#[\p{L}_]${marks}(?:${letter("_")}|-)*`, "gu"),
  mentions: new RegExp(`${mentionName}(?:@${domainPrefix}${domainLabel}${mentionHostEnd}|${mentionEnd})`, "gu"),
};

export function extract(text: string, what: Extract<Step, { kind: "extract" }>["what"]): string[] {
  if (what === "numbers") return numbers(text);
  if (what === "emails") text = text.replace(addressThenLetters, "$& ").replace(lettersThenAddress, "$& ");
  return text.match(patterns[what]) ?? [];
}
