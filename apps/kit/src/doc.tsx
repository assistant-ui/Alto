// One of the skill's pages, as Markdown. Its front matter is for agents: what a page is called is said by the page.
import { Markdown } from "alto-ui/markdown";
import { useMemo, type ComponentProps, type ReactElement } from "react";
import { Code } from "alto-ui/kit/code";
import { CopyButton } from "alto-ui/kit/copy-button";
import { go } from "./route";

function Fence({ children }: ComponentProps<"pre">) {
  const { className = "", children: code } = (children as ReactElement<ComponentProps<"code">>).props;
  return <Code code={String(code).trimEnd()} language={/language-(\S+)/.exec(className)?.[1]} />;
}

export function Doc({ source, name }: { source: string; name: string }) {
  const text = useMemo(() => source.replace(/^---\n[\s\S]*?\n---\n+/, "").replace(/^# .*\n+/, ""), [source]);
  return (
    <section className="piece">
      <div className="doc-head">
        <h2>{name}</h2>
        <CopyButton text={source} label={`Copy ${name}`} />
      </div>
      <div
        className="doc"
        onClick={(e) => {
          const href = (e.target as Element).closest("a")?.getAttribute("href");
          if (href !== "design.md") return;
          e.preventDefault();
          go("rules");
        }}
      >
        <Markdown text={text} pre={Fence} />
      </div>
    </section>
  );
}
