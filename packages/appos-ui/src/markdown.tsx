// What a person or an agent wrote, as Markdown in appOS's document look (.prose, styles.css). Raw HTML in it shows as
// text, and its links open in a new tab. A remote image would tell its host who read the text and when, so it shows as
// a link to it (as text inside a link); an image from the app's own origin shows.
import { createContext, useContext, type ComponentProps } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

/** Inside a link's text, where an image can't be a link of its own. */
const InLink = createContext(false);

/** Markdown's link and image, for a renderer of its own (Bakeoff's agent output). */
export const Link = ({ node: _, ...props }: ComponentProps<"a"> & { node?: unknown }) => (
  <InLink.Provider value>
    <a {...props} target="_blank" rel="noreferrer" />
  </InLink.Provider>
);

/** Another host's: resolved as the browser would (`//host`, `\\host`), not just by its prefix. */
const remote = (src: string) => URL.parse(src, "http://page.invalid/")?.host !== "page.invalid";

export function Image({ node: _, ...props }: ComponentProps<"img"> & { node?: unknown }) {
  const inLink = useContext(InLink);
  const src = typeof props.src === "string" ? props.src : "";
  if (!src || !remote(src)) return <img {...props} />;
  const label = props.alt || "Image";
  return inLink ? label : <a href={src} target="_blank" rel="noreferrer">{label}</a>;
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={{ a: Link, img: Image }}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
