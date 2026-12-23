import { Button, cn, copyText, SEGMENT, SEGMENT_ON, SEGMENTS, Textarea } from "alto-ui";
import { Check, ChevronDown, CircleCheck, Clock3, CodeXml, Copy, Download, List, Sparkles } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ActionIcon, actions } from "./flow";
import { download } from "./library";
import type { Shortcut } from "./model";
import { render, type Output } from "./run";

export type Snapshot = { shortcut: Shortcut; output: Output; id: number };

function count(n: number) {
  return n + (n === 1 ? " item" : " items");
}

export function Result({ snapshot, stale }: { snapshot: Snapshot; stale: boolean }) {
  const { shortcut, output } = snapshot;
  const [checked, setChecked] = useState<number[]>([]);
  const [raw, setRaw] = useState(false);
  const [copy, setCopy] = useState<"ready" | "copied" | "blocked">("ready");
  const timer = useRef<number>(undefined);
  const review = useRef<HTMLElement>(null);
  const { items, duplicates, title } = output;
  const { format } = shortcut;
  const plain = format === "plain";
  const text = render(format, title, items, checked);
  const docs = shortcut.destination === "docs";
  const detail = count(items.length) + (duplicates ? " · " + duplicates + (duplicates === 1 ? " duplicate removed" : " duplicates removed") : "");

  useEffect(() => {
    review.current?.focus({ preventScroll: true });
    return () => clearTimeout(timer.current);
  }, []);

  async function copyList() {
    clearTimeout(timer.current);
    try {
      await copyText(text);
      setCopy("copied");
      timer.current = window.setTimeout(() => setCopy("ready"), 2000);
    } catch {
      setCopy("blocked");
    }
  }
  const copyButton = (
    <Button key="copy" className="flex-1" variant={docs ? "default" : "outline"} onClick={() => void copyList()}>
      {copy === "copied" ? <Check /> : <Copy />}
      {copy === "copied" ? "Copied" : plain ? "Copy text" : docs ? "Copy for Docs" : "Copy Markdown"}
    </Button>
  );
  const fileButton = (
    <Button
      key="download"
      className="flex-1"
      variant={docs ? "outline" : "default"}
      onClick={() => download(title + (plain ? ".txt" : ".md"), text, plain ? "text/plain" : "text/markdown")}
    >
      <Download />
      {plain ? "Download .txt" : "Download .md"}
    </Button>
  );
  return (
    <section className="flex flex-col gap-4 p-4 outline-none" aria-label={"Run result, " + title + ", " + detail} ref={review} tabIndex={-1}>
      <div className="flex items-center gap-2">
        <span
          role="status"
          className={cn("flex items-center gap-1.5 text-meta font-medium", stale ? "text-muted-foreground" : "text-emerald-600 dark:text-emerald-400")}
        >
          {stale ? <Clock3 aria-hidden className="size-3.5" /> : <CircleCheck aria-hidden className="size-3.5" />}
          {stale ? "Previous run" : "Run complete"}
        </span>
        <div role="group" aria-label="Result view" className={cn(SEGMENTS, "ml-auto")}>
          {(
            [
              [false, "List", List],
              [true, plain ? "Text" : "Markdown", CodeXml],
            ] as const
          ).map(([value, label, Icon]) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={raw === value}
              className={cn(SEGMENT, "px-1.5 pointer-coarse:px-2", raw === value && SEGMENT_ON)}
              onClick={() => setRaw(value)}
            >
              <Icon className="size-4" />
            </button>
          ))}
        </div>
      </div>
      {stale && <p className="-mt-2 text-meta text-muted-foreground">This shortcut changed since. Run it again to update the list.</p>}
      <div>
        <h2 className="text-heading break-words">{title}</h2>
        <p className="text-meta text-muted-foreground">{detail}</p>
      </div>
      {raw ? (
        <pre
          tabIndex={0}
          aria-label={plain ? "Text preview" : "Markdown preview"}
          className="overflow-x-auto rounded-surface bg-muted px-3 py-2.5 font-mono text-meta whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {text}
        </pre>
      ) : (
        <ul className="-mx-2">
          {items.map((item, i) =>
            format === "checklist" ? (
              <li key={i}>
                <label className="flex min-h-row cursor-pointer items-center gap-2.5 rounded-control px-2 py-1.5 transition-colors hover:bg-muted/60 has-checked:text-muted-foreground">
                  <input
                    type="checkbox"
                    className="size-4 shrink-0 cursor-pointer"
                    checked={checked.includes(i)}
                    onChange={(e) => {
                      setChecked(e.target.checked ? [...checked, i] : checked.filter((n) => n !== i));
                      setCopy("ready");
                    }}
                  />
                  <span className="min-w-0 break-words">{item}</span>
                </label>
              </li>
            ) : (
              <li key={i} className="flex min-h-row items-center gap-2.5 px-2 py-1.5">
                {format === "numbered" ? (
                  <span className="min-w-4 shrink-0 text-right text-muted-foreground tabular-nums">{i + 1}.</span>
                ) : (
                  format === "bullets" && (
                    <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
                      <span className="size-1.5 rounded-full bg-muted-foreground" />
                    </span>
                  )
                )}
                <span className="min-w-0 wrap-anywhere">{item}</span>
              </li>
            ),
          )}
        </ul>
      )}
      {output.counts.length > 0 && (
        <details open={output.counts.length <= 3} className="border-t pt-3">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-control text-meta font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50">
            Run details
            <ChevronDown aria-hidden className="chevron size-4 transition-transform" />
          </summary>
          <ol className="mt-2 flex flex-col gap-1">
            {shortcut.steps.map((step, i) => (
              <li key={i} className="flex items-center gap-2.5 text-meta">
                <ActionIcon step={step} className="size-6 [&_svg]:size-3.5" />
                <span className="min-w-0 flex-1 truncate">{actions[step.kind].title}</span>
                {step.kind === "ai" && (
                  <span className="flex items-center gap-1 text-muted-foreground" title="Sent to Alto’s AI model">
                    <Sparkles aria-hidden className="size-3" />
                    <span className="sr-only">Sent to Alto’s AI model,</span>
                  </span>
                )}
                <span className="text-muted-foreground tabular-nums">{count(output.counts[i]!)}</span>
              </li>
            ))}
          </ol>
        </details>
      )}
      <div className="flex gap-2 border-t pt-4">{docs ? [copyButton, fileButton] : [fileButton, copyButton]}</div>
      {copy === "blocked" ? (
        <div role="alert" className="text-meta text-destructive">
          The browser blocked copying. Select the text below and copy it, or download the file.
          <Textarea
            aria-label="Result as Markdown"
            className="mt-2 max-h-40 font-mono text-meta text-foreground"
            readOnly
            value={text}
            onFocus={(e) => e.target.select()}
          />
        </div>
      ) : (
        <p className="-mt-2 text-meta text-muted-foreground" role="status">
          {copy === "copied" && "Copied. "}
          {plain
            ? "Paste it into a message, an email or any other app."
            : docs
              ? "Paste into an empty paragraph in Docs to add this list."
              : "Open Markdown and import the downloaded file, or paste the list."}
        </p>
      )}
    </section>
  );
}
