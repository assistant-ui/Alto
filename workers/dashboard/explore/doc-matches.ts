// Local search, one destination per article. Prefer the main guide to a matching subheading
// elsewhere. Keep app names, CLI flags, SDK calls and error messages searchable in the body too.
import { readChapters } from "./doc-content";
import docs from "virtual:docs";
import { docPath, type Doc } from "./doc-list";
import { docTerms, people, removals } from "./doc-terms";

type Match = { doc: Doc; heading?: Doc["headings"][number]; excerpt?: string; mark?: RegExp };
type Passage = Match & { title: string; label: string; terms: string[]; text: string; body: string; code: string };
const frequent = ["first-board", "sign-in", "sharing", "troubleshooting", "build-an-app", "local-development", "embed-an-app"];

export const destination = ({ doc, heading }: Match) => docPath(doc) + (heading ? "#" + heading.id : "");

const normalize = (s: string) => s.toLowerCase().replace(/\bwi-fi\b/g, "wifi").replace(/\be-?mails?\b/g, "email").replace(/[’']/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const startsWord = (text: string, query: string) => text.startsWith(query) || text.includes(" " + query);
const contains = (text: string, phrase: string) => startsWord(text + " ", phrase + " ");

// A table row is more useful than a slice spanning the tail and head of two unrelated methods.
function textOf(node: Element) {
  if (node.matches("table, .doc-table")) {
    return Array.from(node.querySelectorAll("tr"), (row) =>
      Array.from(row.children, (cell) => cell.textContent.trim()).join(" · ")
    ).join("\n");
  }
  if (node.matches("ol, ul")) return Array.from(node.children, (item) => item.textContent.trim()).join("\n");
  return node.textContent.trim();
}

/** Reading from a template keeps screenshots and other resources inert. Stops before each article it has the text of. */
function* makeIndex(articles: Record<string, string>) {
  const template = document.createElement("template");
  const passages: Passage[] = [];
  const vocabulary = new Set<string>();
  const articlesPerWord = new Map<string, number>();
  for (const doc of docs) {
    const title = normalize(doc.title);
    function section(id?: string) {
      const heading = doc.headings.find((h) => h.id === id);
      const terms = (docTerms[doc.slug + (id ? "#" + id : "")] ?? []).map(normalize);
      const label = heading ? normalize(heading.title) : "";
      const body = heading ? "" : normalize(doc.group + " " + doc.slug);
      for (const text of [title, label, ...terms]) for (const word of text.split(" ")) vocabulary.add(word);
      const p = { doc, heading, title, label, terms, body, text: "", code: "" };
      passages.push(p);
      return p;
    }
    let part = section();
    if (articles[doc.slug] === undefined) {
      for (const heading of doc.headings) section(heading.id);
      continue;
    }
    yield;
    template.innerHTML = articles[doc.slug];
    const words = new Set<string>();
    for (const node of template.content.children) {
      const text = textOf(node), plain = normalize(text);
      for (const word of plain.split(" ")) words.add(word);
      if (node.matches("h2, h3")) {
        part = section(node.id);
      } else {
        part.text += "\n" + text;
        part.body += " " + plain;
      }
      // A "text" block is a prompt or a printout, in sentences.
      for (const code of node.querySelectorAll("code")) if (!code.closest("[data-language=text]")) part.code += "\n" + code.textContent.toLowerCase();
    }
    for (const word of words) articlesPerWord.set(word, (articlesPerWord.get(word) ?? 0) + 1);
  }
  return { passages, vocabulary, articlesPerWord };
}

// Opening search requests the rest of the manual once, and again the next time if some of it didn't load. Until then a
// missing chapter's titles and headings are still in the navigation index. The reader's own error boundary handles the link.
async function loadIndex() {
  const chapters = await readChapters();
  const articles = {};
  for (const chapter of chapters) if (chapter.status === "fulfilled") Object.assign(articles, chapter.value);
  const steps = makeIndex(articles);
  let step = steps.next();
  // In pieces: reading it all takes a slow phone most of a second, in which no letter typed would show.
  for (let since = performance.now(); !step.done; step = steps.next()) {
    if (performance.now() - since < 30) continue;
    await new Promise((resolve) => setTimeout(resolve));
    since = performance.now();
  }
  return { ...step.value, partial: chapters.some((chapter) => chapter.status === "rejected") };
}

type Index = Awaited<ReturnType<typeof loadIndex>>;
let pending: Promise<Index> | undefined;
let headings: Omit<Index, "partial"> | undefined;
export const openSearch = () =>
  (pending ??= loadIndex().then((index) => {
    if (index.partial) pending = undefined;
    return index;
  }));

// A missing or extra letter, a substitution, or two letters typed in the wrong order.
function oneEdit(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) ++i;
  if (a.length !== b.length) return a.slice(i + Number(a.length > b.length)) === b.slice(i + Number(b.length > a.length));
  return a.slice(i + 1) === b.slice(i + 1)
    || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
}

/** The passage's line with the most of what was found, around the first of it. */
function excerpt(text: string, mark: RegExp) {
  let best = "", most = 0;
  for (const line of text.split("\n")) {
    const found = new Set(line.toLowerCase().match(mark)).size;
    if (found > most) [best, most] = [line.trim(), found];
  }
  if (!most) return;
  const pos = best.search(mark);
  const start = pos > 36 ? best.indexOf(" ", pos - 35) + 1 : 0;
  const end = best.indexOf(" ", pos + 80);
  return (start > 0 && start < pos ? "…" : "") + best.slice(start < pos ? start : 0, end < 0 ? undefined : end).trim() + (end < 0 ? "" : "…");
}

function phraseFor(raw: string) {
  return normalize(raw)
    .replace(/^help me /, "")
    .replace(/^(?:how (?:do i|can i|to|much does alto)|where (?:is|are|can i find|to)|what (?:is|happens if i)|can i) /, "")
    .replace(/^where did (?:my )?(.+) go$/, "$1")
    .replace(/^get rid of /, "remove ")
    .replace(/^(delete|remove) (?:an?|the|this|my) /, "$1 ")
    // "Delete the app but keep my account" should find the app, even if "account" occurs more often.
    .replace(/^((?:delete|remove) .+?) (?:but keep|but not|without (?:deleting|losing|removing)) .+$/, "$1")
    .replace(/\bmy /g, "")
    .replace(/\bon (android|iphone|ipad|mac)$/, "$1")
    .trim();
}

const filler = new Set("a an the is it this that was by how do does did can could i me my you your what where when to for on of in from with at".split(" "));
// In a short query, words such as "after" and "get" may be part of an exact name.
const questionWords = new Set("am im are were we us our they their theirs he she him her its why while there after before if will would should then now have had has got get want need just something and or but through whether much about into later wants nothing around stuff".split(" "));

// Match "turning" and "turned" to "turn", "copies" to "copy" and "searches" to "search". Short queries and code names keep their spelling.
function rootOf(word: string) {
  const root = word.replace(/ies$/, "y").replace(/(ss|x|ch|sh)es$|(?:ing|ed|s)$/, "$1");
  return root.length >= 4 ? root : word;
}

/** `strict`: every word counts as typed. `asking`: a question, whose words also match in another form. */
function wordsIn(phrase: string, { vocabulary, articlesPerWord }: Omit<Index, "partial">, strict: boolean, asking = !strict && new Set(phrase.split(" ")).size >= 5) {
  const all = [...new Set(phrase.split(" "))];
  const telling = all.filter((word) => !filler.has(word) && (!asking || !questionWords.has(word)));
  const words = (telling.length ? telling : all).map((word) => {
    // A word of the docs, or the beginning of one, stays as typed. So does one with several possible spellings.
    if (word.length < 5 || vocabulary.has(word) || articlesPerWord.has(word)) return word;
    for (const known of vocabulary) if (known.startsWith(word)) return word;
    for (const known of articlesPerWord.keys()) if (known.startsWith(word)) return word;
    // The first letter is seldom the wrong one: "acount" is "account" before "count".
    const near = [...vocabulary].filter((candidate) => oneEdit(word, candidate));
    const alike = near.filter((candidate) => candidate[0] === word[0]);
    const [correction, another] = alike.length ? alike : near;
    return correction && !another ? correction : word;
  }).map((word) => ({
    word,
    root: asking ? rootOf(word) : word,
    // A word that identifies a handful of articles is worth more than one on every page.
    weight: 1 + Math.log2((docs.length + 1) / ((articlesPerWord.get(word) ?? docs.length) + 1)) / 4,
  }));
  return { words, asking, keywords: words.map(({ word }) => word).join(" ") };
}

/** The words a passage has: more in a heading than in a title, and least in the text. */
function scoreWords(p: Passage, words: ReturnType<typeof wordsIn>["words"], seen?: Set<string>) {
  let score = 0, hits = 0;
  for (const { word, weight, root } of words) {
    if (contains(p.label, word)) score += 9 * weight;
    else if (contains(p.title, word)) score += 7 * weight;
    else if (p.terms.some((term) => contains(term, word))) score += 6 * weight;
    else if (startsWord(p.label, word) || startsWord(p.title, word) || p.terms.some((term) => startsWord(term, word))) score += 5 * weight;
    else if (root !== word && (startsWord(p.label, root) || startsWord(p.title, root) || p.terms.some((term) => startsWord(term, root)))) score += 4 * weight;
    else if (startsWord(p.body, word)) score += 2 * weight;
    else if (root !== word && startsWord(p.body, root)) score += 1.5 * weight;
    else continue;
    seen?.add(word);
    hits++;
  }
  return { score, hits };
}

type Query = { phrase: string; typed: string; punctuated: boolean; requireAll: boolean } & ReturnType<typeof wordsIn>;
/** What puts a page first, from the top. `asTyped`: it has the query, or each flag and path in it, as typed. */
function rank(p: Passage, { phrase, typed, punctuated, words, keywords, requireAll, asking }: Query, asTyped: boolean, seen?: Set<string>) {
  const title = p.heading ? "" : p.title;
  let base = 0;
  // 1. A word with punctuation inside ("sign-in"): the page named so. "--host", "/api" and "_app" are no words.
  if (punctuated && /^[\p{L}\p{N}]/u.test(typed) && (p.terms.includes(phrase) || contains(title, phrase))) base = 140;
  // 2. Other punctuation: the pages with it as typed, in the reference the method's own row before a mention.
  else if (punctuated && asTyped) base = p.doc.category !== "api" ? 100 : p.text.toLowerCase().includes("\n" + typed) || p.text.toLowerCase().includes("\nawait " + typed) ? 134 : 122;
  // 3. The query is the page's title, or another name for it.
  if (title === phrase) return base + 100;
  // A bare CLI invocation belongs with its flags, even when several tutorials run the same command.
  if (p.doc.slug === "release-commands" && p.label && phrase === "alto " + p.label) return base + 90;
  if (p.terms.includes(phrase)) return base + 95;
  if (p.terms.includes(keywords)) return base + 80;
  // 4. The query's words, and more for those that stand together.
  let { score, hits } = scoreWords(p, words, seen);
  // Keep a distinctive subject in view even when the reader uses a different verb.
  const topic = p.terms.some((term) => term.length >= 4 && contains(phrase, term));
  // A question can use several words the article never does. Code paths still need every part.
  const minimum = asking ? Math.min(words.length, 2) : 0.6 * words.length;
  if (!hits || (requireAll ? hits < words.length : !topic && hits < minimum)) return base;
  if (topic) score += 12 * hits / words.length;
  if (hits === words.length) score += 10;
  if (p.terms.some((term) => term.includes(" ") && contains(phrase, term))) score += 12;
  if (title) {
    if (title.startsWith(phrase + " ")) score += 48;
    else if (contains(title, phrase)) score += 28;
    else if (normalize(p.doc.slug) === phrase) score += 17;
    score++;
  } else if (p.label === phrase) score += 40;
  else if (contains(p.label, phrase)) score += 20;
  if (contains(p.body, phrase)) score += 7;
  if (phrase.startsWith("alto ") && contains(p.body, phrase)) score += 20;
  if (p.doc.category === "use") score += 3;
  return base + score;
}

/** Where a call's arguments end, from after its opening bracket. An argument can be a call or a function. */
function endOfCall(query: string, from: number) {
  let end = from;
  for (let open = 1; open && end < query.length; end++) open += query[end] === "(" ? 1 : query[end] === ")" ? -1 : 0;
  return end;
}

/** A call without its arguments, which are the reader's own: share(address) is looked up as share(). Words after it count. */
function withoutArguments(query: string) {
  const call = /^[a-z][\w.]*\(/.exec(query)?.[0];
  if (!call) return query;
  const after = query.slice(endOfCall(query, call.length));
  return /[\p{L}\p{N}]/u.test(after) ? call + ")" + after : call;
}

const pathLike = /[a-z0-9][.:/_][a-z0-9]/i;

// "worker.info" and "file.id", but not "Next.js", "alto.town", "did.json" or "e.g.".
const memberLike = /^[a-z]\w+(?:\.\w{2,})+$/;
const fileOrSite = /\.(?:[cm]?[jt]sx?|json|html?|css|md|wbn|zip|com|org|net|io|dev|town)$/;

/** The SDK names in a question ("why does alto.ready() hang"), and its other words. */
function namesIn(query: string) {
  const names: { name: string; call: boolean }[] = [];
  let others = "", at = 0;
  for (const { 0: call, index } of query.matchAll(/(?<![\w.])[a-z][\w.]*\(/g)) {
    // Inside another call's arguments, or a plural: "file(s)".
    if (index < at || /^e?s\)/.test(query.slice(index + call.length))) continue;
    names.push({ name: call.slice(0, -1), call: true });
    others += query.slice(at, index) + " ";
    at = endOfCall(query, index + call.length);
  }
  const words = (others + query.slice(at)).split(/\s+/).filter((word) => {
    const name = word.replace(/^[^@\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    const scopedPackage = /^@[\w-]+(?:\/[\w-]+)+$/.test(name);
    if (!scopedPackage && (!memberLike.test(name) || fileOrSite.test(name))) return true;
    names.push({ name, call: false });
  });
  return { names, others: normalize(words.join(" ")) };
}

/**
 * A call, or a question about SDK names: the passages that have one, the reference first, and the other words choose
 * among them. None for a method the docs don't have, rather than pages that share its words.
 * Undefined when this is neither.
 */
function resultsByName(query: string, index: Index, unbracketed = false): Match[] | undefined {
  const { names, others } = namesIn(query);
  if (!names.length || (!others && !names[0].call)) return;
  const patterns = names.map(({ name, call }) => {
    const own = name.replace(/\./g, "\\.");
    // "share()" is any object's share(…), "alto.ready()" also a mention without brackets. A name still being typed may go on.
    const end = !call ? (query.endsWith(name) ? "" : "(?!\\w)") : name.includes(".") ? "(?!\\w|\\.\\w)" : unbracketed ? "(?!\\w| [a-z])" : "(?=\\()";
    // A call may leave out the start of its path: "env.alto.schedule()" is this.env.alto.schedule(…). One on alto has it whole.
    const partial = call && !name.startsWith("alto.");
    return { has: new RegExp(`(?<!${partial ? "\\w" : "[\\w.]"})${own}${end}`), row: new RegExp(`^(?:await )?${partial ? "(?:\\w+\\.)*" : ""}${own}${end}`, "m"), term: normalize(name) };
  });
  // A call alone has only the words of its name to choose by.
  const telling = (others || names.map(({ name }) => normalize(name)).join(" ")).split(" ").filter((word) => !filler.has(word) && !questionWords.has(word)).join(" ");
  const words = telling ? wordsIn(telling, index, false, true).words : [];
  const best = new Map<string, { p: Passage; score: number }>();
  for (const p of index.passages) {
    const text = unbracketed ? p.code : ((p.heading?.title ?? p.doc.title) + "\n" + p.text).toLowerCase();
    let score = 0;
    // The guides, a mention in the reference, the method's own row, a section docTerms names it for. Close enough
    // for the other words to pick a section of the reference, too far for them to bring a guide before it.
    for (const { has, row, term } of patterns) if (has.test(text)) score += p.doc.category !== "api" ? 10 : p.terms.includes(term) ? 64 : row.test(text) ? 60 : 52;
    if (!score) continue;
    // Of two alike, a section before the top of the page.
    score += Math.min(30, scoreWords(p, words).score) + (p.heading ? 1 : 0);
    if (score > (best.get(p.doc.slug)?.score ?? 0)) best.set(p.doc.slug, { p, score });
  }
  // The docs may name it without its brackets, as they do emptyTrash. Only in code, and with no word after it, as
  // in a comment there: the docs have "undo" as a word, and no such method.
  if (!best.size && !unbracketed && names.some(({ name, call }) => call && !name.includes("."))) return resultsByName(query, index, true);
  if (!best.size) return names.some(({ name, call }) => call || name.startsWith("alto.")) ? [] : undefined;
  const mark = new RegExp([...patterns.map(({ has }) => has.source), ...(others ? words : []).map(({ root }) => `\\b${root}\\p{L}*`)].join("|"), "giu");
  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, 12).map(({ p }) => ({
    doc: p.doc, heading: p.heading, mark,
    excerpt: excerpt(p.text.split("\n").filter((line) => patterns.some(({ has }) => has.test(line.toLowerCase()))).join("\n"), mark),
  }));
}

const removing = /^(?:delet|remov|uninstall|eras|clear|wip|discard|revok|disconnect|kick|ban)(?:e|ing|ning)?$/;
/** What else is done to an account. "Close" and "cancel" are said of tabs and jobs too. */
const ending = /^(?:clos|cancel|deactivat|disabl|terminat)(?:e|ing|ling)?$/;
const removable = new Map(Object.entries(removals).flatMap(([at, things]) => things.split(" ").map((thing) => [thing, at] as const)));
const removableAs = (word: string) => removable.get(word) ?? removable.get(word.replace(/s$/, ""));
const closing = "your-data#close-your-account", leaving = "your-data#leave-a-shared-computer";
// "from this computer" is where, not what.
const place = / (?:from|on|off|in) (?:(?:this|that|my|the|a|an|our|your|shared|other|old|new) )+(?:computer|laptop|mac|pc|device|browser|phone|tablet|iphone|ipad)s?\b/;
/** What ends the thing to remove: where it is, or another half of the sentence. */
const afterThing = /^(?:from|in|on|off|out|of|at|to|for|with|by|and|or|but|without|because|before|after|when|if|so|that|then|which|who|i|we|you|called|named)$/;
/** What a person or a link that is about sharing can be called besides. Not an external link, or a code editor. */
const shared = /^(?:guests?|invited?|invitation|shar(?:e|ed|ing)|edit|view|only|old|other|another|former|past|new|extra|wrong|public|expired|broken|files?|boards?|folders?|documents?|team|group|community|list)$/;
// Words that say when or how, not what: "today", "permanently".
const emphasis = /ly$|^(?:all|whole|entire|please|help|today|tonight|tomorrow|now|asap|soon|forever|good|right|away|again|already|anymore|yet)$/;
/** Whose data it is, or where: the one on Alto. An account can be called more. */
const ours = /^(?:altos?|cloud|own|personal)$/, whichAccount = /^(?:altos?|cloud|own|personal|user|old|other|second|current|existing|servers?|site|website|platform)$/;

/**
 * Where a request to remove something goes: the section for the thing named straight after the verb, which its last word
 * says (guest files are files). What it is in only tells which people or chat are meant ("remove someone from a
 * community"). Undefined for anything else, as for what is gone already.
 *
 * Closing the account takes the most, so it is first only when the account, Alto or everything there is what goes:
 * "delete my own account today", "remove my account from Alto", "erase my data", "cancel my account". Not for "delete
 * everything in Trash", "clear Alto cache", "delete account picture", or a page that only has the word. Then it is
 * lower down, never left out (results).
 */
function removalOf(query: string): { at?: string; then?: string } | undefined {
  const asked = " " + normalize(query).replace(/\b(?:get|getting) rid of\b/g, "remove");
  const words = asked.replace(place, "").trim().split(" "), here = place.test(asked);
  const verb = words.findIndex((word) => removing.test(word) || ending.test(word));
  if (verb < 0 || words.some((word) => /^(?:restor|recover|undo)/.test(word) || word === "back")) return;
  const rest = words.slice(verb + 1), end = rest.findIndex((word) => afterThing.test(word));
  const telling = (list: string[]) => list.filter((word) => !filler.has(word) && !questionWords.has(word) && !emphasis.test(word));
  // "The app I want to delete": named before the verb.
  const named = end < 0 ? rest : rest.slice(0, end), after = telling(named), thing = after.length ? after : telling(words.slice(0, verb));
  const last = thing.at(-1) ?? "";
  // Where it is, up to the next half of the sentence.
  const where = /^(?:from|in|on|off|out|of|at)$/.test(rest[end] ?? ""), on = rest.slice(end + 1), stop = on.findIndex((word) => afterThing.test(word));
  const inside = where ? telling(stop < 0 ? on : on.slice(0, stop)) : [];
  const account = /^accounts?$/.test(last), which = account ? whichAccount : ours;
  // "Me" is a filler, but "delete me from Alto" isn't.
  const what = account ? "account" : thing.filter((word) => !ours.test(word)).join(" ") || (thing.includes("alto") ? "alto" : named.includes("me") && inside.length ? "me" : "");
  const mine = account ? thing.slice(0, -1).every((word) => which.test(word))
    : /^(?:alto|everything|data|information|profile|me)$/.test(what) && !ending.test(words[verb]) && (!where || inside.length > 0);
  if (mine && !/^(?:clear|uninstall|disconnect|revok)/.test(words[verb]) && inside.every((word) => which.test(word)))
    return here ? { at: leaving, then: "accounts#close-your-account" } : { at: closing };
  if (ending.test(words[verb])) return;
  let at = removableAs(last) ?? (last === "history" ? removableAs(thing.at(-2) ?? "") : undefined);
  const group = words.some((word) => /^(?:community|communities|groups?|channels?)$/.test(word));
  if (at?.startsWith("apps#") || /^drafts?$/.test(last)) at = thing.some((word) => /^drafts?$/.test(word)) && thing.some((word) => /^apps?$/.test(word)) ? "apps#delete-an-app-draft" : at;
  else if (at === removable.get("someone") && (rest[end] === "to" || !thing.every((word) => removableAs(word) === at || shared.test(word)))) at = undefined;
  else if (group && at === removable.get("someone")) at = "community#remove-someone-or-let-them-back-in";
  else if (group && at === removable.get("chat")) at = "community";
  return { at: at === closing ? undefined : at };
}

/**
 * A request about someone's access, with the person as "someone": who they are is no word of the guides, and would only
 * lead to a page that happens to have it. "Make it read-only for Sam", "take access away from my boss", "remove Priya".
 */
function withSomeone(query: string, { vocabulary, articlesPerWord }: Index) {
  if (/\b(?:apps?|tools?|agents?|api|servers?|workers?|methods?|sdk|mcp|cli)\b/i.test(query)) return query;
  const known = (name: string) => {
    const word = name.toLowerCase();
    if (people.includes(word.replace(/s$/, ""))) return false;
    if (vocabulary.has(word) || articlesPerWord.has(word) || articlesPerWord.has(rootOf(word))) return true;
    for (const other of articlesPerWord.keys()) if (other.startsWith(word) || (word.length > 4 && oneEdit(word, other))) return true;
    return false;
  };
  // Straight after "remove" most words are things: only a name with its capital, or one of `people`, is a person there.
  const named = query.replace(/\b(remove|removing|kick|ban|block|invite|stop|let) (?:(?:my|our|a|an|the|one) )?(\p{L}{2,})(?![\p{L}\p{N}.(/-])/giu,
    (all, verb: string, word: string) => (!known(word) && (/^\p{Lu}/u.test(word) || people.includes(word)) ? verb + " someone" : all));
  if (!/\b(?:read.only|view.only|viewer|editor|edit|editing|access|shar(?:e|ing)|unshare|invit(?:e|ing))\b/i.test(named)) return named;
  const [, first, rest] = /^(?:(?:my|our|a|an|the|one) )?(\p{L}{2,})( (?:can['’]?t|cannot|can not|should ?n['’]?t|can|may) .*)$/iu.exec(named) ?? [];
  if (first && !filler.has(first.toLowerCase()) && !known(first)) return "someone" + rest;
  return named.replace(/\b(for|from|with|to|so) (?:(?:my|our|a|an|the|one) )?(\p{L}{2,})(?:['’]s)?(?![\p{L}\p{N}.(/-])/giu, (all, before: string, word: string) => (known(word) ? all : before + " someone"));
}

/** The best passage of each page, by rank(). */
export function results(query: string, index?: Index): Match[] {
  const request = query.trim().slice(0, 240).replace(/^(?:(?:please|(?:can|could|would) you|i want to|i need to|i['’]d like to) )+/i, "");
  const asIs = (index ? withSomeone(request, index) : request).toLowerCase();
  const byName = index && resultsByName(asIs, index);
  if (byName) return byName;
  const raw = withoutArguments(asIs);
  const phrase = phraseFor(raw);
  if (!phrase) return frequent.flatMap((slug) => docs.filter((p) => p.slug === slug).map((doc) => ({ doc })));
  // Titles, headings and synonyms are searchable while full text is still on the way. With no text there is no stop.
  const available = index ?? (headings ??= makeIndex({}).next().value!);
  const requireAll = pathLike.test(raw);
  // Unless a page or a heading is called just that.
  const asksRemoval = removalOf(asIs);
  const removal = asksRemoval && available.passages.some((p) => p.terms.includes(phrase) || phraseFor(p.heading ? p.label : p.title) === phrase) ? undefined : asksRemoval;
  const { words: every, asking, keywords } = wordsIn(phrase, available, requireAll);
  // What is to be removed says where to go. The verb is in every guide about removing something else ("uninstall" says an app).
  const things = removal ? every.filter(({ word }) => (!removing.test(word) || word.startsWith("uninstall")) && word !== "everything") : [];
  const words = things.length ? things : every;
  // As typed, but for what ends it: "alto.ready()" is in the text as alto.ready(options?) too.
  const typed = raw.replace(/[^\p{L}\p{N}]+$/u, "");
  const asked = { phrase, typed, punctuated: typed !== normalize(typed), words, keywords, requireAll, asking };
  const names = typed.split(/\s+/).filter((word) => /^(?:--|_|\/)\w/.test(word));
  const typedMark = typed.length > 1 ? new RegExp(typed.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&"), "giu") : undefined;
  // Not a word of one letter, which is everywhere. normalize() drops apostrophes: "cant" is can’t in the text.
  // "copies" and "series" don't start with their root, so the word is looked for as well.
  const long = words.flatMap(({ word, root }) => (word.startsWith(root) ? [{ text: root, more: root !== word }] : [{ text: word, more: false }, { text: root, more: true }]))
    .filter(({ text }) => text.length > 1)
    .sort((a, b) => b.text.length - a.text.length)
    .map(({ text, more }) => [...text].join("[’']?") + (more ? "\\p{L}*" : ""));
  const wordMark = long.length ? new RegExp(`\\b(?:${long.join("|")})`, "giu") : undefined;
  const best = new Map<string, Match & { score: number; text: string }>();
  // Keep track of the words each article covers, even across separate headings.
  const coverage = new Map<string, Set<string>>();
  for (const p of available.passages) {
    if (asking && !p.heading) coverage.set(p.doc.slug, new Set());
    const text = ((p.heading?.title ?? p.doc.title) + "\n" + p.text).toLowerCase();
    const exact = text.includes(typed);
    const asTyped = exact || (names.length > 0 && names.every((name) => text.includes(name)));
    let score = rank(p, asked, asTyped, coverage.get(p.doc.slug));
    const at = p.doc.slug + (p.heading ? "#" + p.heading.id : "");
    if (removal?.at === at) score += 200;
    else if (removal?.then === at) score += 100;
    if (score > (best.get(p.doc.slug)?.score ?? 0)) {
      const show = !contains(p.title, phrase) && !contains(p.label, phrase);
      const mark = exact ? typedMark : wordMark;
      best.set(p.doc.slug, { doc: p.doc, heading: p.heading, score, mark, text: show ? p.text : "" });
    }
  }
  // For longer questions, prefer a guide that also covers the rest of the question.
  for (const [slug, seen] of coverage) {
    const match = best.get(slug);
    if (!match) continue;
    for (const { word, weight } of words) if (seen.has(word)) match.score += 2 * weight;
    if (match.doc.category === "use") match.score += 4;
  }
  const ranked = [...best.values()].sort((a, b) => b.score - a.score);
  // Someone who removes something else mustn't read first how to close the account. It moves down a place, no further.
  if (removal && removal.at !== closing) {
    const other = ranked.findIndex(({ heading }) => heading?.id !== "close-your-account");
    if (other > 0) ranked.unshift(...ranked.splice(other, 1));
  }
  // Only scan the winning sections for excerpts.
  return ranked.slice(0, 12).map(({ text, ...match }) => ({
    ...match, excerpt: text && match.mark ? excerpt(text, match.mark) : undefined,
  }));
}
