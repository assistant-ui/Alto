// What the person said to Chat elsewhere in Alto (a new tab's field), for a new conversation's box: they send it. Alto
// hands it to this page alone, with a message of its own that the SDK doesn't have (workers/dashboard/src/agents/assistant/told.ts), and
// keeps it until it hears that Chat has it. So nothing is lost to a page that goes, and nothing is there twice: each has
// an id, taken once in this browser.
//
//   Chat → Alto  alto:said {}              this page takes what is said
//   Alto → Chat  alto:said {}              it is an Alto that says it so
//   Alto → Chat  alto:said { id, text, links }  `links`: what is linked in the words, by its name there, and where. An Alto from
//                                           before Dec 29, 2026 also names a mode, which Chat no longer has: it is left out.
//   Chat → Alto  alto:said { took: id }    it is in the box, and kept
//
// Only Alto's own page is heard. An Alto from before Dec 29, 2026, still open in a tab, puts the words in this page's
// address (/#say=…), as any link could: that counts only where Alto doesn't answer. It can go once none is left.
import type { Named } from "./linking";

export type Said = { id: string; text: string; links?: Named[] };

/** How long an Alto that knows the message may take to say so. */
const ANSWER_MS = 2_000;
/** An Alto that puts them in the address may do so twice as it opens Chat. */
const TWICE_MS = 10_000;

const waiting: Said[] = [];
/** Whether Alto said it hands them over; undefined until it has, or is late. */
let hands: boolean | undefined;
let taken: { text: string; at: number } | undefined;
let changed = () => {};

/** What the address said, read at once: a press or a send may change the address before it is known whether it counts. */
let addressed: { text: string }[] = [];
const inAddress = () => new URLSearchParams(location.hash.slice(1));
function readAddress() {
  const what = inAddress();
  const text = what.get("say");
  if (text && !addressed.some((a) => a.text === text)) addressed.push({ text });
  if (hands === false) takeAddressed();
}
function takeAddressed() {
  if (inAddress().has("say")) history.replaceState(history.state, "", location.pathname + location.search);
  for (const { text } of addressed) {
    if (taken?.text === text && Date.now() - taken.at < TWICE_MS) continue;
    taken = { text, at: Date.now() };
    add({ id: crypto.randomUUID(), text });
  }
  addressed = [];
}

const isNamed = (n: Partial<Named> | null): n is Named => (n?.at === undefined || (Array.isArray(n.at) && n.at.every(Number.isInteger))) && typeof n?.name === "string" && typeof n.link?.to === "string" && ["file", "app", "chat"].includes(n.link.kind);

function add(said: Said) {
  if (!waiting.some((w) => w.id === said.id)) waiting.push(said);
  changed();
}

if (window.parent !== window) {
  addEventListener("message", (e: MessageEvent<{ type?: unknown; id?: unknown; text?: unknown; links?: unknown } | null>) => {
    if (e.source !== window.parent || e.data?.type !== "alto:said") return;
    hands = true;
    addressed = [];
    const { id, text, links } = e.data;
    if (typeof id === "string" && typeof text === "string" && text) add({ id, text, ...(Array.isArray(links) && { links: links.filter(isNamed) }) });
  });
  window.parent.postMessage({ type: "alto:said" }, "*");
  setTimeout(() => {
    hands ??= false;
    if (!hands) takeAddressed();
  }, ANSWER_MS);
  readAddress();
  addEventListener("popstate", () => !hands && readAddress());
}

/**
 * Calls `take` with each that waits, now and as they come. It says whether the page has it: one it hasn't waits on, for the
 * next call, and Alto keeps it.
 */
export function onSaid(take: (said: Said) => boolean): () => void {
  changed = () => {
    for (const said of [...waiting]) {
      if (!take(said)) return;
      waiting.splice(waiting.indexOf(said), 1);
      window.parent.postMessage({ type: "alto:said", took: said.id }, "*");
    }
  };
  changed();
  return () => void (changed = () => {});
}
