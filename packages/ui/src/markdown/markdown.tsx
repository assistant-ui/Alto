// What a person or an agent wrote, as Markdown in Alto's document look (.prose, alto-ui/styles.css). Raw HTML in it shows as
// text, and its links open in a new tab (Written). A remote image would tell its host who read the text and when, so it
// shows as a link to it (as text inside a link); an image from the app's own origin shows.
import { createContext, useContext, useMemo, type ComponentProps, type MouseEvent, type ReactElement } from "react";
import ReactMarkdown, { type Options } from "react-markdown";
import remarkCjkFriendly from "remark-cjk-friendly/parseOnly";
import remarkGfm from "remark-gfm";
import { Boundary } from "../controls/boundary";
import { cn } from "../controls/cn";
import { bareAddresses } from "./bare-address";
import { addressed, bounded, defined, isQuick, tooMuch, unkerned } from "./markdown-limits";
import type { Ask } from "./markdown-reader";
import { ownPicture } from "./own-picture";
import { useWithin } from "./use-within";

/** Inside a link's text, where an image can't be a link of its own. */
const InLink = createContext(false);

const stop = (e: MouseEvent) => e.preventDefault();

/**
 * An address somebody wrote, as a link: it opens in a new tab. One with no whole address ("notes.md", "#part") would open
 * this app's own page there, outside Alto, so it opens nothing. What Alto does with the others is the same for any link in
 * an app (altoAgent).
 */
function Written(props: ComponentProps<"a">) {
  return <a {...props} rel="noreferrer" {...(URL.canParse(props.href ?? "") ? { target: "_blank" } : { onClick: stop, onAuxClick: stop })} />;
}

/** Markdown's link and image, for a renderer of its own (Bakeoff's agent output). */
export const Link = ({ node: _, ...props }: ComponentProps<"a"> & { node?: unknown }) => (
  <InLink.Provider value>
    <Written {...props} />
  </InLink.Provider>
);

export function Image({ node: _, ...props }: ComponentProps<"img"> & { node?: unknown }) {
  const inLink = useContext(InLink);
  const src = typeof props.src === "string" ? props.src : "";
  const own = ownPicture(src);
  if (!src || own) return <img {...props} src={own} />;
  const label = props.alt || "Image";
  return inLink ? label : <Written href={URL.parse(src, document.baseURI)?.href}>{label}</Written>;
}

/** `asWritten`: what shows instead of `text` where that would show as written, for an app whose steps leave something out. */
type Props = { text: string; message?: boolean; asWritten?: string; pre?: (props: ComponentProps<"pre">) => ReactElement; rehype?: Options["rehypePlugins"] };

/** The text as it was written; `soon`, for as long as it is being read: one that is read at once isn't seen as its source before. */
const Plain = ({ text, soon }: { text: string; soon?: boolean }) => (
  <div className={cn("prose", unkerned(text))}>
    <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }} className={soon ? "shown-late" : undefined}>
      {text}
    </p>
  </div>
);

type Tree = Parameters<NonNullable<ReturnType<typeof bounded>>>[0];
/** A text to draw, with the tree a worker made of it, if one did. */
type Read = { text: string; tree?: Tree };

const Drawn = ({ read: { text, tree }, message, pre, rehype }: Omit<Props, "text"> & { read: Read }) => (
  <div className={cn("prose", unkerned(text))}>
    <ReactMarkdown
      remarkPlugins={tree ? [] : [[remarkGfm, { singleTilde: false }], remarkCjkFriendly, ...(message ? [defined] : []), bareAddresses, addressed]}
      // An app's steps change the tree they get, and React may draw more than once.
      rehypePlugins={[tree ? () => () => (rehype?.length ? structuredClone(tree) : tree) as never : bounded, ...(rehype ?? [])]}
      components={{ a: Link, img: Image, ...(pre && { pre }) }}
    >
      {tree ? "" : text}
    </ReactMarkdown>
  </div>
);

const reader = () => new Worker(new URL("./markdown-worker.ts", import.meta.url), { type: "module" });
export { reader as markdownWorker };

/** A short text is read here, a long one by a worker, whose tree the page draws as react-markdown draws its own. */
function Reading({ text, message, asWritten = text, pre, rehype }: Props) {
  const { made, working } = useWithin<Read>(
    reader,
    useMemo(() => (isQuick(text) ? { now: { text } } : { ask: { text, message } satisfies Ask, made: (tree: Tree) => ({ text, tree }) }), [text, message]),
  );
  const drawn = useMemo(() => made && <Drawn read={made} message={message} pre={pre} rehype={rehype} />, [made, message, pre, rehype]);
  return drawn ?? <Plain text={asWritten} soon={working} />;
}

/**
 * `message`: the text is one, not a file (defined). `pre` draws its fenced code, such as in color. `rehype`: steps over its HTML before it is drawn (Community marks mentions).
 * A long text is read beside the page (a worker), and stays as it was drawn until then: give it a `key` where another
 * document can take its place. One that is too much to draw (tooMuch), takes too long to read, or can't be
 * drawn shows as it was written, and the page round it goes on.
 */
export function Markdown(props: Props) {
  const { text, asWritten = text } = props;
  const much = useMemo(() => tooMuch(text), [text]);
  if (much) return <Plain text={asWritten} />;
  return (
    <Boundary of={text} instead={<Plain text={asWritten} />}>
      <Reading {...props} />
    </Boundary>
  );
}
