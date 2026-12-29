import { Boundary } from "alto-ui/boundary";
import { isQuick, tooMuch, unkerned } from "alto-ui/markdown-limits";
import { withoutPictures } from "alto-ui/markdown-pictures";
import { type Job, useWithin } from "alto-ui/use-within";
import DOMPurify from "dompurify";
import { useMemo } from "react";
import { cn } from "./lib/utils";
import { partsOf, type Part } from "./markdown-parts";
import { ReviewBlockView } from "./review-blocks";
import { sanitizer } from "./sanitize";

const clean = sanitizer(DOMPurify);

type Props = { text: string; className?: string };

/** The text as it was written; `soon`, while it is being read. */
const Written = ({ text, className, soon }: Props & { soon?: boolean }) => <p className={cn("[overflow-wrap:anywhere] whitespace-pre-wrap", soon && "shown-late", className)}>{text}</p>;

/**
 * Markdown with the summary's ```nomos-api-diff blocks drawn as components; its text as it was written, where it is too
 * much to draw or can't be. A long one is read beside the page (a worker); what it is made to is cleaned here, always.
 */
export function Markdown({ text, className }: Props) {
  const props = useMemo(() => ({ text, className: cn(unkerned(withoutPictures(text).text), className) }), [text, className]);
  const much = useMemo(() => tooMuch(text), [text]);
  if (much) return <Written {...props} />;
  return (
    <Boundary of={text} instead={<Written {...props} />}>
      <Read {...props} />
    </Boundary>
  );
}

const reader = () => new Worker(new URL("./markdown-worker.ts", import.meta.url), { type: "module" });

function Read(props: Props) {
  const { text } = props;
  const job = useMemo((): Job<Part[]> => {
    const { text: words, back } = withoutPictures(text);
    const made = (parts: Part[]) => cleaned(parts, back);
    return isQuick(words) ? { now: made(partsOf(words)) } : { ask: words, made };
  }, [text]);
  const { made: parts, working } = useWithin(reader, job);
  return parts ? <Drawn parts={parts} className={props.className} /> : <Written {...props} soon={working} />;
}

/** The parts with their HTML cleaned, and its pictures in it; undefined where these make it more than a page draws. */
function cleaned(parts: Part[], back: (html: string) => string | undefined): Part[] | undefined {
  const out: Part[] = [];
  for (const p of parts) {
    const text = back(p.kind === "block" ? p.body : p.html);
    if (text === undefined) return undefined;
    out.push(p.kind === "block" ? { ...p, body: text } : { kind: "md", html: clean(text) });
  }
  return out;
}

function Drawn({ parts, className }: { parts: Part[]; className?: string }) {
  return (
    <div className={cn("[&>*+*]:mt-[0.75em]", className)}>
      {parts.map((p, i) =>
        p.kind === "block" ? (
          <ReviewBlockView key={i} lang={p.lang} body={p.body} className="my-4" />
        ) : (
          <div key={i} className="md" dangerouslySetInnerHTML={{ __html: p.html }} />
        ),
      )}
    </div>
  );
}
