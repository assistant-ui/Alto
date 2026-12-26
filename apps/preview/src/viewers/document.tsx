// Markdown as the document it makes: alto-ui/markdown's reading of it, in the kit's look (styles.css .prose), its fenced
// code in color.
import { alto } from "@alto-os/sdk";
import { Code } from "alto-ui/kit/code";
import { Markdown } from "alto-ui/markdown";
import { isValidElement, type ComponentProps, type MouseEvent } from "react";

const Fence = ({ children }: ComponentProps<"pre">) => {
  if (!isValidElement<{ className?: string; children?: unknown }>(children)) return <pre>{children}</pre>;
  const language = /language-(\S+)/.exec(children.props.className ?? "")?.[1] ?? "";
  return <Code code={String(children.props.children ?? "").replace(/\n$/, "")} language={language} />;
};

/** The facts some files start with, between two lines of dashes, are data: shown as such, not as a heading. */
const withFacts = (text: string) => text.replace(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/, "```yaml\n$1\n```\n\n");

/** A heading's name in a link, as GitHub makes it. */
const slug = (text: string) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, "").replace(/\s/g, "-");

function follow(e: MouseEvent<HTMLElement>) {
  const href = (e.target as Element).closest("a")?.getAttribute("href");
  // A mail link is the browser's.
  if (href == null || /^mailto:/i.test(href)) return;
  // Only this one file is here, so a link to a file beside it leads nowhere.
  e.preventDefault();
  if (/^https?:/i.test(href)) return void alto.openExternal(href).catch(() => {});
  if (!href.startsWith("#")) return;
  let name = href.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {
    // As it is written.
  }
  [...e.currentTarget.querySelectorAll("h1, h2, h3, h4, h5, h6")].find((h) => slug(h.textContent) === name.toLowerCase())?.scrollIntoView({ block: "start" });
}

export default function Document({ text }: { text: string }) {
  return (
    <article className="document" onClick={follow}>
      <Markdown text={withFacts(text)} pre={Fence} />
    </article>
  );
}
