import { cn } from "alto-ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { imageType, imageUrl } from "../shared/content";
import { pageOf, scrollToSection } from "./markdown";
import { htmlOf, TooMuch } from "./markdown-html";
import { hasMarks, MARKS_NOTE, showMarks } from "alto-ui/hidden-marks";
import { isQuick, tooMuch, unkerned } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { within } from "alto-ui/within";
import { bytesOf } from "./changes";
import { parentDir } from "./committed";
import { linkedSection, openLinked, setLinkedSection } from "./navigation";
import { Marks, NOTE } from "./ui";

export const isMarkdown = (path: string) => /\.(md|markdown|mdown)$/i.test(path);

/** `doc`: where the file `shown` is drawn. */
function markdownHooks(shown: string, doc: ParentNode) {
  return {
    dir: parentDir(shown),
    // A section of the file that is shown already: it isn't drawn again, so nothing later would scroll to it.
    open: (p: string, section?: string) => (p === shown && section !== undefined ? scrollToSection(doc, section) : void openLinked(p, section)),
    async image(p: string) {
      const data = imageType(p) ? await bytesOf(p).catch(() => undefined) : undefined;
      return data ? imageUrl(p, data) : undefined;
    },
  };
}

/** A text file as it is written, wrapped; `soon`, while it is being read as a page. */
export const Plain = ({ text, soon }: { text: string; soon?: boolean }) => <pre className={cn(soon && "shown-late", "px-6 py-5 font-mono text-meta [overflow-wrap:anywhere] whitespace-pre-wrap")}>{showMarks(text)}</pre>;

const TOO_LARGE = "This file is too much to show as a page. This is its text.";
const readMarkdown = () => new Worker(new URL("./markdown-worker.ts", import.meta.url), { type: "module" });

/** A Markdown file, in alto-ui's prose (markdown.ts sanitizes it, with its links and images); its text while a long one is read, and, with why, where it can't be a page. */
export function Markdown({ text, p }: { text: string; p: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [why, setWhy] = useState<string>();
  const [reading, setReading] = useState(false);
  const look = useMemo(() => unkerned(withoutPictures(text).text), [text]);
  /** Another number each time it is drawn. */
  const [drawn, setDrawn] = useState(0);
  useEffect(() => {
    const doc = ref.current;
    if (!doc) return;
    const show = (make: () => string | undefined) => {
      setReading(false);
      try {
        const html = make();
        if (html === undefined) throw new TooMuch();
        doc.replaceChildren(pageOf(html, markdownHooks(p, doc)));
        setWhy(undefined);
        setDrawn((n) => n + 1);
      } catch (e) {
        doc.replaceChildren();
        setWhy(e instanceof TooMuch ? TOO_LARGE : "This file couldn't be shown as a page. This is its text.");
      }
    };
    if (tooMuch(text)) return show(() => undefined);
    const { text: words, back } = withoutPictures(text);
    if (isQuick(words)) return show(() => back(htmlOf(words)));
    doc.replaceChildren();
    setWhy(undefined);
    setReading(true);
    return within<string>(readMarkdown, words, (html) => show(() => (html === undefined ? undefined : back(html))));
  }, [text, p]);
  // Once it is on the page, and its text no longer above it.
  useEffect(() => {
    const linked = linkedSection;
    if (!drawn || !ref.current || !linked || (linked.path !== p && linked.path !== parentDir(p))) return;
    setLinkedSection(undefined);
    scrollToSection(ref.current, linked.section);
  }, [drawn]);
  return (
    <>
      {hasMarks(text) && <Marks>{why === undefined ? "This has hidden characters that change the order it reads in. In its code they are shown as [U+202E] and the like." : MARKS_NOTE}</Marks>}
      {why !== undefined && (
        <>
          <p className={cn(NOTE, "border-b border-foreground/[0.06] px-6 py-2 max-sm:px-4")}>{why}</p>
          <Plain text={text} />
        </>
      )}
      {reading && <Plain text={text} soon />}
      <div ref={ref} hidden={reading || why !== undefined} className={cn("markdown prose max-w-none px-6 pt-5 pb-7 max-sm:px-4", look)} />
    </>
  );
}
