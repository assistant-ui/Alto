// Finds words on the page, in the bar: the kit's ConversationSearch over the page's blocks as they are drawn now. What it
// finds is marked where it stands (the CSS Custom Highlight API, find.css), which changes nothing in the editor's text.
import { ConversationSearch, type SearchHit } from "alto-ui/kit";
import { kept } from "alto-ui/rebase";
import { useEffect, useRef, useState } from "react";
import type { Block } from "../shared/doc";
import { usePlaced } from "./placed";
import { rangeOf, wordsOf } from "./words";
import "./find.css";

/** Where one is: a stretch of the page's text, or the field that has it, which can't be marked in part. */
type Place = Range | HTMLInputElement | HTMLTextAreaElement;
type Occurrence = { block: string; text: string; start: number; end: number };
const MARK = "pages-found";
const MARK_ON = "pages-found-on";
/** How much of what is around the words is shown with them. */
const AROUND = 48;
const graphemes = new Intl.Segmenter();

/** Map NFC offsets back to the original UTF-16 offsets used by DOM ranges. */
function sourceOffsets(text: string) {
  const offsets = [0];
  for (const { segment, index } of graphemes.segment(text)) {
    const nfc = segment.normalize();
    // Inside a changed grapheme there may be no corresponding boundary in the original.
    for (let i = 1; i < nfc.length; i++) offsets.push(nfc === segment ? index + i : -1);
    offsets.push(index + segment.length);
  }
  return offsets;
}

/** The words in a block, wherever they are in it, however they are marked, in small letters or capitals. */
function inBlock(row: HTMLElement, words: RegExp, fields = row) {
  const found: { place: Place; start: number; end: number; before: string; match: string; after: string }[] = [];
  const lines: string[] = [];
  let offset = 0;
  const look = (text: string, place: (from: number, to: number) => Place) => {
    const nfc = text.normalize();
    const changed = nfc !== text;
    let offsets: number[] | undefined;
    for (const { 0: match, index } of nfc.matchAll(words)) {
      if (changed) offsets ??= sourceOffsets(text);
      // Inside a grapheme that NFC changed there is no place in the page's own text: the match is the whole of it.
      let first = index;
      let last = index + match.length;
      while (offsets && offsets[first]! < 0) first--;
      while (offsets && offsets[last]! < 0) last++;
      const from = offsets?.[first] ?? first;
      const to = offsets?.[last] ?? last;
      const start = offset + index;
      found.push({ place: place(from, to), start, end: start + match.length, before: text.slice(Math.max(0, from - AROUND), from), match: text.slice(from, to), after: text.slice(to, to + AROUND) });
    }
    lines.push(nfc);
    offset += nfc.length + 1;
  };
  // A button's words are the app's, not the page's.
  const { text, parts } = wordsOf(row, (node) => !!node.parentElement?.closest("button, textarea, [aria-hidden='true']"));
  // Line by line: nothing is found across a hard line break.
  let begins = 0;
  for (const ends of [...parts.filter((p) => p.node.nodeName === "BR").map((p) => p.from), text.length]) {
    const line = begins;
    look(text.slice(line, ends), (from, to) => rangeOf(parts, line + from, line + to));
    begins = ends + 1;
  }
  for (const field of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input:not([type]), input[type='text'], textarea")) look(field.value, () => field);
  return { source: lines.join("\n"), found };
}

/** A match's number in its block can change when somebody edits the words before it. */
function findOccurrence(was: Occurrence | undefined, next: Occurrence[]) {
  if (!was) return -1;
  const text = next.find((hit) => hit.block === was.block)?.text;
  if (!text) return -1;
  // Appending or cutting at the end leaves earlier matches in place, even when the block ends in another copy.
  let start: number | undefined = was.start;
  if (!text.startsWith(was.text) && !was.text.startsWith(text)) {
    // An earlier copy can share the match's opening words, hiding where the edit began.
    start = text.endsWith(was.text.slice(was.start)) ? was.start + text.length - was.text.length : kept(was.text, text, was.start, was.end)?.[0];
  }
  return next.findIndex((hit) => hit.block === was.block && hit.start === start);
}

export function Find({ root, blocks, el, onClose }: { root: { current: HTMLElement | null }; blocks: Block[]; el: (block: string) => HTMLElement | null | undefined; onClose: () => void }) {
  const [words, setWords] = useState("");
  /** The one asked for: a new object each time, so that the page is drawn again, and goes there, also for the one it is on. */
  const [{ current }, setCurrent] = useState({ current: 0 });
  const [hits, setHits] = useState<SearchHit[]>([]);
  const places = useRef<Place[]>([]);
  /** The person asked for another one: the page goes to it. What somebody else writes meanwhile moves nothing. */
  const going = useRef(false);
  /** The hit it shows, to stay on when others come or go above it. When it is gone, the one that has its number is shown, or the last. */
  const shown = useRef<Occurrence>(undefined);
  /** The hit the person went to: gone and back, as when a letter in it is typed again, it is shown again, unless the one shown for it was stayed on. */
  const went = useRef<Occurrence>(undefined);
  const self = useRef<HTMLDivElement>(null);
  const at = Math.min(current, Math.max(0, hits.length - 1));
  usePlaced(root, () => {
    const asked = words.trim().normalize();
    const next: SearchHit[] = [];
    const occurrences: Occurrence[] = [];
    places.current = [];
    if (asked) {
      const literal = asked.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
      // Some accents stay separate even in NFC: after a Latin, Greek or Cyrillic letter a match doesn't end just before
      // one. In other scripts such a mark is part of how a word is written (a virama, a tone mark, a vowel sign), and
      // part of a word is found as anywhere.
      const accented = /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}]$/u.test(asked);
      const like = new RegExp(literal + (accented ? "(?!(?=\\p{M})\\p{Diacritic})" : ""), "giu");
      // Tables and grids keep their fields over the editor's empty rows. Only the fields belong to the page.
      const cells = new Map<string, HTMLElement>();
      for (const box of root.current?.parentElement?.querySelectorAll<HTMLElement>(':scope > .drawn > [data-for]:is([data-kind="table"], [data-kind="grid"])') ?? []) cells.set(box.dataset.for!, box);
      blocks.forEach((block, i) => {
        const row = el(block.id);
        if (!row) return;
        const { source, found } = inBlock(row, like, cells.get(block.id));
        found.forEach(({ place, start, end, ...hit }, n) => {
          places.current.push(place);
          occurrences.push({ block: block.id, text: source, start, end });
          next.push({ ...hit, id: `${block.id} ${n}`, at: i / Math.max(1, blocks.length - 1) });
        });
      });
    }
    let now = Math.min(current, next.length - 1);
    if (going.current) went.current = occurrences[now];
    else {
      const stays = findOccurrence(shown.current, occurrences);
      const back = shown.current === went.current ? stays : findOccurrence(went.current, occurrences);
      if (stays >= 0 && stays !== now && back !== now) {
        setCurrent({ current: (now = stays) });
        if (shown.current !== went.current) went.current = undefined;
      }
      if (back >= 0 && back === now) went.current = occurrences[now];
    }
    shown.current = occurrences[now];
    const on = places.current[now];
    if (typeof Highlight !== "undefined" && CSS.highlights) {
      const mark = (name: string, ranges: Place[]) => CSS.highlights.set(name, Object.assign(new Highlight(...ranges.filter((p) => p instanceof Range)), { priority: 1 }));
      mark(MARK, places.current.filter((p) => p !== on));
      mark(MARK_ON, on ? [on] : []);
    }
    if (going.current) {
      going.current = false;
      (on instanceof Range ? on.startContainer.parentElement : on)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    setHits((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next));
  });
  useEffect(() => () => void (CSS.highlights?.delete(MARK), CSS.highlights?.delete(MARK_ON)), []);
  // Opened by its button, it is there to be typed in.
  useEffect(() => void self.current?.querySelector("input")?.focus(), []);
  const ask = (to: string) => {
    going.current = true;
    setWords(to);
    setCurrent({ current: 0 });
  };
  return (
    <div ref={self}>
      <ConversationSearch
        label="Find in page"
        value={words}
        hits={hits}
        current={at}
        onChange={ask}
        onCurrent={(to) => ((going.current = true), setCurrent({ current: to }))}
        onClose={onClose}
        refocus={() => document.querySelector<HTMLElement>(".bar-find button")}
      />
    </div>
  );
}
