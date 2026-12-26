import { ArrowDown01Icon, ArrowUp01Icon, CodeIcon, Copy01Icon, FileDownloadIcon, ListViewIcon, Tick02Icon } from "@hugeicons/core-free-icons";
import { copyText } from "alto-ui/clipboard";
import { Fold, Icon, IconSwap, Notice, Segments, TextSwap } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";
import { actions } from "./flow";
import { download } from "./library";
import type { Shortcut } from "./model";
import { render, type Output } from "./run";

export type Snapshot = { shortcut: Shortcut; output: Output; id: number; checked: number[] };

function count(n: number) {
  return n + (n === 1 ? " item" : " items");
}

export function Result({ snapshot, stale, check }: { snapshot: Snapshot; stale: boolean; check: (checked: number[]) => void }) {
  const { shortcut, output, checked } = snapshot;
  const [raw, setRaw] = useState(false);
  const [details, setDetails] = useState(output.counts.length <= 3);
  const [copy, setCopy] = useState<"ready" | "copied" | "blocked">("ready");
  const review = useRef<HTMLElement>(null);
  const { items, duplicates, title } = output;
  const { format } = shortcut;
  const plain = format === "plain";
  const text = render(format, title, items, checked);
  const first = shortcut.destination === "docs";
  const detail = count(items.length) + (duplicates ? " · " + duplicates + (duplicates === 1 ? " duplicate removed" : " duplicates removed") : "");

  useEffect(() => {
    review.current?.focus();
  }, []);
  useEffect(() => {
    if (copy !== "copied") return;
    const timer = setTimeout(() => setCopy("ready"), 2000);
    return () => clearTimeout(timer);
  }, [copy]);

  const copyButton = (
    <button
      type="button"
      key="copy"
      className={first ? "solid-btn" : "muted-btn"}
      onClick={() => {
        void copyText(text).then(
          () => setCopy("copied"),
          () => {
            setRaw(true);
            setCopy("blocked");
          },
        );
      }}
    >
      <IconSwap name={copy === "copied" ? Tick02Icon : Copy01Icon} />
      <TextSwap>{copy === "copied" ? "Copied" : "Copy"}</TextSwap>
    </button>
  );
  const fileButton = (
    <button
      type="button"
      key="download"
      className={first ? "muted-btn" : "solid-btn"}
      onClick={() => download(title + (plain ? ".txt" : ".md"), text, plain ? "text/plain" : "text/markdown")}
    >
      <Icon name={FileDownloadIcon} />
      {plain ? "Download .txt" : "Download .md"}
    </button>
  );
  return (
    <section className="result" aria-label={"Run result, " + title + ", " + detail} ref={review} tabIndex={-1}>
      <div className="row">
        <p role="status" className="hint">
          {stale ? "Previous run" : "Run complete"}
        </p>
        <Segments
          label="Result view"
          value={raw ? "text" : "list"}
          options={[
            { value: "list", label: "List", icon: ListViewIcon },
            { value: "text", label: plain ? "Text" : "Markdown", icon: CodeIcon },
          ]}
          onChange={(v) => setRaw(v === "text")}
        />
      </div>
      {stale && <p className="hint">This shortcut changed. Run it again to update the list.</p>}
      <div>
        <h2>{title}</h2>
        <p className="hint">{detail}</p>
      </div>
      {raw ? (
        <div className="field">
          <textarea aria-label={plain ? "Text preview" : "Markdown preview"} readOnly value={text} onFocus={(e) => e.target.select()} />
        </div>
      ) : (
        <ol className={"items " + format}>
          {items.map((item, i) => (
            <li key={i}>
              {format === "checklist" ? (
                <label>
                  <input
                    type="checkbox"
                    checked={checked.includes(i)}
                    onChange={(e) => {
                      check(e.target.checked ? [...checked, i] : checked.filter((n) => n !== i));
                      setCopy("ready");
                    }}
                  />
                  <span>{item}</span>
                </label>
              ) : (
                item
              )}
            </li>
          ))}
        </ol>
      )}
      {output.counts.length > 0 && (
        <div>
          <button type="button" className="tb details" aria-expanded={details} onClick={() => setDetails(!details)}>
            Run details <IconSwap name={details ? ArrowUp01Icon : ArrowDown01Icon} />
          </button>
          <Fold open={details}>
            <ol>
              {shortcut.steps.map((step, i) => (
                <li key={i} className="row">
                  <Icon name={actions[step.kind].icon} />
                  <span>{actions[step.kind].title}</span>
                  <span className="hint">{count(output.counts[i]!)}</span>
                </li>
              ))}
            </ol>
          </Fold>
        </div>
      )}
      <div className="exports">{first ? [copyButton, fileButton] : [fileButton, copyButton]}</div>
      {copy === "blocked" && (
        <Notice tone="problem" title="The browser blocked copying.">
          Select the text above and copy it, or download the file.
        </Notice>
      )}
      <span role="status" className="sr-only">
        {copy === "copied" && "Copied"}
      </span>
    </section>
  );
}
