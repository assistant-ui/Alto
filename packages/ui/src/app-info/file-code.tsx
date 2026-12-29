// A file's code, in GitHub's colors and wrapped where its place ends. Shiki reads it with GitHub's grammars and themes;
// each grammar is a chunk of the bundle, loaded the first time a file needs it. A build's file can be a megabyte on one
// line, so it is colored as far as the person has scrolled, a little at a time, and only what is near has its colors in
// the page. The rest is plain.
import { languageOf, readerOf, readTo, runsOf, type Reader } from "../code-colors";
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

/** A part of the file, in one run with the ones around it. `reader`: once it has come past it, while it is near. */
const Piece = memo(function Piece({ text, from, reader, watch }: { text: string; from: number; reader: Reader | undefined; watch: (node: Element) => () => void }) {
  const node = useRef<HTMLSpanElement>(null);
  useEffect(() => watch(node.current!), [watch]);
  return (
    <span ref={node}>
      {reader
        ? runsOf(text, from, reader).map((run) => (
            <span key={run.at} style={{ color: run.color }}>
              {run.text}
            </span>
          ))
        : text}
    </span>
  );
});

// The system's, or in Alto itself the one it has on (<html data-theme>).
const scheme = matchMedia("(prefers-color-scheme: dark)");
const isDark = () => (document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : scheme.matches);
function onScheme(heard: () => void) {
  const chosen = new MutationObserver(heard);
  chosen.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  scheme.addEventListener("change", heard);
  return () => (chosen.disconnect(), scheme.removeEventListener("change", heard));
}

const PIECE = 4_000;
function piecesOf(text: string) {
  const pieces = [];
  for (let from = 0; from < text.length; ) {
    let end = Math.min(from + PIECE, text.length);
    // Not between the two halves of one character.
    if (/[\uDC00-\uDFFF]/.test(text[end] ?? "")) end++;
    pieces.push({ from, text: text.slice(from, end) });
    from = end;
  }
  return pieces;
}

export function FileCode({ text, path }: { text: string; path: string }) {
  const dark = useSyncExternalStore(onScheme, isDark);
  const pre = useRef<HTMLPreElement>(null);
  const pieces = useMemo(() => piecesOf(text), [text]);
  /** The pieces in sight or close to it, by their place among them. */
  const [near, setNear] = useState<ReadonlySet<number>>(() => new Set([0, 1]));
  const watch = useMemo(() => {
    let sight: IntersectionObserver | undefined;
    return (node: Element) => {
      sight ??= new IntersectionObserver(
        (changes) =>
          setNear((was) => {
            const now = new Set(was);
            for (const { target, isIntersecting } of changes) {
              const at = [...target.parentElement!.children].indexOf(target);
              if (isIntersecting) now.add(at);
              else now.delete(at);
            }
            return now;
          }),
        { root: pre.current, rootMargin: "800px 0px" },
      );
      sight.observe(node);
      return () => sight!.unobserve(node);
    };
  }, []);
  const [colored, setColored] = useState<{ reader: Reader; at: number }>();
  useEffect(() => {
    const language = languageOf(path, text);
    let gone = false;
    // Without its grammar it stays plain.
    if (language) readerOf(text, language, dark).then((reader) => !gone && setColored({ reader, at: 0 }), () => {});
    return () => void (gone = true);
  }, [text, path, dark]);
  const reader = colored?.reader;
  const last = pieces[Math.min(Math.max(0, ...near), pieces.length - 1)];
  const until = last ? last.from + last.text.length : 0;
  useEffect(() => {
    if (reader) return readTo(reader, until, () => setColored({ reader, at: reader.at }));
  }, [reader, until]);
  return (
    <div className="code-block is-bare">
      <pre ref={pre} translate="no" tabIndex={0} aria-label={path}>
        <code>
          {pieces.map((piece, i) => (
            <Piece key={piece.from} {...piece} watch={watch} reader={near.has(i) && colored && colored.at >= piece.from + piece.text.length ? reader : undefined} />
          ))}
        </code>
      </pre>
    </div>
  );
}
