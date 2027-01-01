// Text and code, in color where its language is known, and Markdown as the document it makes. A long one shows its start: the rest is a download away.
import "./text.css";
import "alto-ui/print.css";
import { BookOpen01Icon, SourceCodeIcon, TextWrapIcon } from "@hugeicons/core-free-icons";
import { errorText } from "alto-ui/error-text";
import { IconButton, Segments } from "alto-ui/kit";
import { Code } from "alto-ui/kit/code";
import { CopyButton } from "alto-ui/kit/copy-button";
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType } from "react";
import { extensionOf } from "alto-ui/file-kinds";
import { keepScroll } from "alto-ui/places";
import { encodingOf, wordsOf } from "alto-ui/file-text";
import { NotUtf8, Tools, type ViewerProps } from "../viewer";

/** What is shown at most, and what is colored or read as Markdown at most, in bytes: past these the page slows down. */
const MOST = 2 * 1024 * 1024;
const COLORED = 300 * 1024;
const MARKDOWN = new Set(["md", "markdown"]);
const PROSE = new Set(["", "txt", "md", "markdown", "log", "tex"]);

export default function Text({ reader, name, onReady, onFail }: ViewerProps) {
  const { size } = reader.original;
  const language = extensionOf(name) || name.toLowerCase();
  const [text, setText] = useState<string>();
  const [clean, setClean] = useState(true);
  const [Document, setDocument] = useState<ComponentType<{ text: string }>>();
  const [view, setView] = useState<"read" | "source">("read");
  const markdown = MARKDOWN.has(extensionOf(name)) && size <= COLORED;
  // Until the person says, by what kind of text its name says it is.
  const [wraps, setWraps] = useState<boolean>();
  const wrap = wraps ?? PROSE.has(extensionOf(name));
  const tell = useRef({ onReady, onFail });
  tell.current = { onReady, onFail };
  useEffect(() => {
    let here = true;
    // Without its reader a document is still there to see, as its source.
    Promise.all([reader.range(0, Math.min(size, MOST)), markdown ? import("./document").catch(() => undefined) : undefined]).then(
      ([bytes, document]) => {
        if (!here) return;
        setDocument(() => document?.default);
        const words = wordsOf(bytes, encodingOf(bytes), false, size > MOST);
        setText(words.text);
        setClean(words.clean);
        tell.current.onReady();
      },
      (e: unknown) => here && tell.current.onFail(errorText(e)),
    );
    return () => void (here = false);
  }, [reader, size, markdown]);
  const scroller = useRef<HTMLElement>(null);
  useLayoutEffect(() => (text === undefined ? undefined : keepScroll(reader.original.id, scroller.current!)), [reader, text === undefined]);
  const reading = !!Document && view === "read";
  return (
    <div className="text">
      <main ref={scroller} className="text-scroll" data-wrap={wrap || reading || undefined}>
        {text !== undefined && (Document && reading ? <Document text={text} /> : <Code bare code={text} language={size <= COLORED ? language : ""} title={name} />)}
        {size > MOST && <p className="quiet">This is its first 2 MB. Download it for the rest.</p>}
      </main>
      {/* Out of sight: as high as the code is on paper, for the height Alto prints (text.css). */}
      {text !== undefined && !reading && (
        <div className="code-block is-bare on-sheet" aria-hidden>
          <pre>{text}</pre>
        </div>
      )}
      {text !== undefined && (
        <Tools label="Text">
          {Document && (
            <Segments
              label="View"
              value={view}
              options={[
                { value: "read", label: "Read", icon: BookOpen01Icon },
                { value: "source", label: "Source", icon: SourceCodeIcon },
              ]}
              onChange={setView}
            />
          )}
          {!clean && <NotUtf8 />}
          {!reading && (
            <>
              {/* On a phone there is no room for both this and what is said above. */}
              {clean && <span className="fact">{size > MOST && "First "}{(text.split("\n").length - (text.endsWith("\n") ? 1 : 0)).toLocaleString()} lines</span>}
              <span className="pill-line" />
              <IconButton icon={TextWrapIcon} label="Wrap lines" side="top" on={wrap} onClick={() => setWraps(!wrap)} />
            </>
          )}
          <CopyButton text={text} label={size > MOST ? "Copy the first 2 MB" : "Copy all"} />
        </Tools>
      )}
    </div>
  );
}
