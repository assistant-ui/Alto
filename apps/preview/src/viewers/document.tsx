// Markdown as the document it makes: alto-ui/markdown's reading of it, in the kit's look (.prose), its fenced
// code in color.
import "./text.css";
import { Code } from "alto-ui/kit/code";
import { Markdown } from "alto-ui/markdown";
import { isValidElement, type ComponentProps, type MouseEvent } from "react";
import { factsAsCode } from "../../../shared/front-matter";
import { headingIds } from "../../../shared/heading-id";

const Fence = ({ children }: ComponentProps<"pre">) => {
  if (!isValidElement<{ className?: string; children?: unknown }>(children)) return <pre>{children}</pre>;
  const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? "";
  return <Code code={String(children.props.children ?? "").replace(/\n$/, "")} language={language} />;
};

type HastNode = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: HastNode[] };

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** A heading's escaped text without raw HTML or images, as Markdown and Forge pass to headingIds. */
const headingHtml = (node: HastNode): string =>
  node.type === "raw" || node.tagName === "img"
    ? ""
    : node.type === "text"
      ? escape(node.value ?? "")
      : (node.children ?? []).map(headingHtml).join("");

/** Gives each heading its GitHub id as the document is drawn. */
const headings = () => (tree: HastNode) => {
  const nextId = headingIds();
  const walk = (node: HastNode) => {
    if (node.type === "element" && /^h[1-6]$/.test(node.tagName ?? "")) {
      if (!node.properties?.id) node.properties = { ...node.properties, id: nextId(headingHtml(node)) };
      return;
    }
    for (const child of node.children ?? []) walk(child);
  };
  walk(tree);
};
const HEADINGS = [headings];

/** A link to a heading or a footnote scrolls there. The others are alto-ui/markdown's. */
function follow(e: MouseEvent<HTMLElement>) {
  const href = (e.target as Element).closest("a")?.getAttribute("href");
  if (!href?.startsWith("#")) return;
  const written = href.slice(1);
  if (!written) return;
  let name = written;
  try {
    name = decodeURIComponent(written);
  } catch {
    // As it is written.
  }
  const page = e.currentTarget;
  const at = (id: string) => page.querySelector(`[id="${CSS.escape(id)}"]`);
  // A footnote's id is percent-encoded as its link is; a heading's is the words themselves.
  (at(written) ?? at(name.toLowerCase()))?.scrollIntoView({ block: "start" });
}

export default function Document({ text }: { text: string }) {
  return (
    <article className="document" onClick={follow}>
      <Markdown text={factsAsCode(text)} pre={Fence} rehype={HEADINGS} />
    </article>
  );
}
