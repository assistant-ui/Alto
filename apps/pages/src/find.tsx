// Finds words on the page, in the bar: the kit's ConversationSearch over the page's blocks as they are drawn now. What it
// finds is marked where it stands (the CSS Custom Highlight API, find.css), which changes nothing in the editor's text.
import { ConversationSearch, type SearchHit } from "alto-ui/kit";
import { kept, stretch } from "alto-ui/rebase";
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
/** What is typed in a field changes nothing in the page's elements: a block with one is read again each time. */
const FIELDS = "input:not([type]), input[type='text'], textarea";
/** A block as Find last read it. */
type Read = { row: HTMLElement; fields: boolean; at: number; places: Place[]; hits: SearchHit[]; occurrences: Occurrence[] };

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
  for (const field of fields.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(FIELDS)) look(field.value, () => field);
  return { source: lines.join("\n"), found };
}

/** The page's nodes that changed since it was last asked, with every node they are in: a block whose row isn't one is as it was read. */
function watching(root: HTMLElement) {
  const changed = new Set<Node>();
  // Something hidden or shown again can be above a block: then every block is read again.
  let hidden = false;
  const note = (records: MutationRecord[]) => {
    for (const { type, target, addedNodes, removedNodes } of records) {
      hidden ||= type === "attributes";
      changed.add(target);
      removedNodes.forEach((node) => changed.add(node));
      // A row put back with all that is in it may have been changed while it was out.
      for (const node of addedNodes) {
        changed.add(node);
        if (node instanceof Element) for (const inner of node.querySelectorAll("*")) changed.add(inner);
      }
    }
  };
  const rows = new MutationObserver(note);
  rows.observe(root, { childList: true, subtree: true, characterData: true, attributeFilter: ["aria-hidden"] });
  return {
    root,
    stop: () => rows.disconnect(),
    changed() {
      note(rows.takeRecords());
      const within = hidden ? undefined : new Set<Node>();
      for (const node of within ? changed : []) for (let up: Node | null = node; up && !within!.has(up); up = up.parentNode) within!.add(up);
      changed.clear();
      hidden = false;
      return within;
    },
  };
}

const sameHit = (a: SearchHit, b: SearchHit) => a.id === b.id && a.at === b.at && a.before === b.before && a.match === b.match && a.after === b.after;
const same = <T,>(a: T[], b: T[], like = (x: T, y: T) => x === y) => a.length === b.length && a.every((x, i) => like(x, b[i]!));

/** By a sign or a line's end, with or without a space between: where an item or a sentence is cut. */
const BY_SIGN = /(?<=(?:^|[\p{P}\p{S}])\s*)|(?=\s*(?:$|[\p{P}\p{S}]))/muy;
/** Between two letters: in a word, or anywhere in a script without spaces. */
const IN_WORD = /(?<=[\p{L}\p{N}\p{M}])(?=[\p{L}\p{N}\p{M}])/uy;

/** Where a match starts once `long` characters are taken out of its block, as late as at `last`. Undefined when it went with them. */
function afterCut({ text, start, end }: Occurrence, last: number, long: number) {
  const is = (where: RegExp, at: number) => ((where.lastIndex = at), where.test(text));
  // A cut hardly ends inside the match when another leaves it whole, nor inside a word.
  const likely = (at: number) => (at > start && at < end ? -9 : is(IN_WORD, at) ? -2 : is(BY_SIGN, at) ? 1 : 0);
  // "red apple, green apple." is "red apple." without ", green apple" and without "apple, green ": of the cuts that
  // leave the same text it is the one with the likeliest ends, or the last of these.
  let [from, most] = [last, -Infinity];
  for (let at = last; at === last || (at >= 0 && text[at] === text[at + long]); at--) {
    const ends = likely(at) + likely(at + long);
    if (ends > most) [from, most] = [at, ends];
  }
  return end <= from ? start : start >= from + long ? start - long : undefined;
}

/** A match's number in its block can change when somebody edits the words before it. */
function findOccurrence(was: Occurrence | undefined, next: Occurrence[]) {
  if (!was) return -1;
  const text = next.find((hit) => hit.block === was.block)?.text;
  if (!text) return -1;
  // Appending or cutting at the end leaves earlier matches in place, even when the block ends in another copy.
  let start: number | undefined = was.start;
  if (!text.startsWith(was.text) && !was.text.startsWith(text)) {
    const { from, to, toB } = stretch(was.text, text);
    if (toB === from) start = afterCut(was, from, to - from);
    // An earlier copy can share the match's opening words, hiding where the edit began.
    else start = text.endsWith(was.text.slice(was.start)) ? was.start + text.length - was.text.length : kept(was.text, text, was.start, was.end)?.[0];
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
  /** Each block as it was last read, for these words, and what has changed in the page since. */
  const read = useRef({ asked: "", watch: undefined as ReturnType<typeof watching> | undefined, blocks: new Map<string, Read>() });
  const marks = useRef<{ all: Highlight; on: Highlight }>(undefined);
  usePlaced(root, () => {
    const asked = words.trim().normalize();
    const last = read.current;
    const home = root.current ?? undefined;
    const marked = typeof Highlight !== "undefined" && CSS.highlights ? (marks.current ??= { all: Object.assign(new Highlight(), { priority: 1 }), on: Object.assign(new Highlight(), { priority: 1 }) }) : undefined;
    const unmark = (place: Place) => place instanceof Range && (marked?.all.delete(place), marked?.on.delete(place));
    if (last.watch?.root !== home || last.asked !== asked) {
      if (last.watch?.root !== home) (last.watch?.stop(), (last.watch = home && watching(home)));
      last.asked = asked;
      last.blocks.clear();
      marked?.all.clear();
      marked?.on.clear();
    }
    const changed = last.watch?.changed();
    const kept = new Map<string, Read>();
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
        const at = i / Math.max(1, blocks.length - 1);
        const box = cells.get(block.id);
        let one = last.blocks.get(block.id);
        // Only a block whose words may have changed is read again: a page's other blocks cost nothing to type in one.
        if (!one || one.row !== row || one.fields || box || !changed || changed.has(row) || !home?.contains(row)) {
          const { source, found } = inBlock(row, like, box);
          const hits = found.map(({ place, start, end, ...hit }, n) => ({ ...hit, id: `${block.id} ${n}`, at }));
          one?.places.forEach(unmark);
          one = {
            row,
            fields: !!(box ?? row).querySelector(FIELDS),
            at,
            places: found.map(({ place }) => place),
            hits: one && same(one.hits, hits, sameHit) ? one.hits : hits,
            occurrences: found.map(({ start, end }) => ({ block: block.id, text: source, start, end })),
          };
          for (const place of one.places) if (place instanceof Range) marked?.all.add(place);
        } else if (one.at !== at) one = { ...one, at, hits: one.hits.map((hit) => ({ ...hit, at })) };
        kept.set(block.id, one);
        for (const place of one.places) places.current.push(place);
        for (const occurrence of one.occurrences) occurrences.push(occurrence);
        for (const hit of one.hits) next.push(hit);
      });
    }
    for (const [id, one] of last.blocks) if (!kept.has(id)) one.places.forEach(unmark);
    last.blocks = kept;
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
    if (marked) {
      // The one it was on, if it is still there, is marked as the others again.
      for (const place of marked.on) marked.all.add(place);
      marked.on.clear();
      if (on instanceof Range) (marked.all.delete(on), marked.on.add(on));
      CSS.highlights.set(MARK, marked.all);
      CSS.highlights.set(MARK_ON, marked.on);
    }
    if (going.current) {
      going.current = false;
      (on instanceof Range ? on.startContainer.parentElement : on)?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
    setHits((was) => (same(was, next) ? was : next));
  });
  useEffect(
    () => () => {
      CSS.highlights?.delete(MARK);
      CSS.highlights?.delete(MARK_ON);
      read.current.watch?.stop();
      read.current.watch = undefined;
    },
    [],
  );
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
