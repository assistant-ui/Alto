// The design system's Showcase: category Tabs above a framed window with the file name in the middle of its bar and
// a Code and Preview switch at the right, and dots beneath when a category has more than one example. The window
// keeps one height across tabs, views and examples.
import { highlightFence } from "appos-ui/highlight";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

export interface ShowcaseExample {
  file: string;
  code: string;
  /** A fence's language for appos-ui/highlight: "html", "sh", "jsx". */
  lang: string;
  preview?: ReactNode;
}

export interface ShowcaseItem {
  value: string;
  label: string;
  examples: ShowcaseExample[];
}

/** A code block, plain until its highlighting has loaded. */
function Code({ code, lang }: { code: string; lang: string }) {
  const [html, setHtml] = useState<string>();
  useEffect(() => {
    let live = true;
    // HTML's <script> highlights as JavaScript only once that grammar is in.
    const ready = lang === "html" ? highlightFence("", "js") : Promise.resolve();
    void ready.then(() => highlightFence(code, lang)).then((h) => live && setHtml(h));
    return () => {
      live = false;
    };
  }, [code, lang]);
  return (
    <pre className="doc-code">
      {html ? <code dangerouslySetInnerHTML={{ __html: html }} /> : <code>{code}</code>}
    </pre>
  );
}

export function Showcase({ items, height = 360, label }: { items: ShowcaseItem[]; height?: number; label: string }) {
  const [tab, setTab] = useState(items[0]!.value);
  const [view, setView] = useState<"code" | "preview">("preview");
  const [page, setPage] = useState(0);
  const item = items.find((it) => it.value === tab) ?? items[0]!;
  const n = Math.min(page, item.examples.length - 1);
  const ex = item.examples[n]!;
  const showCode = view === "code" || ex.preview == null;

  return (
    <div className="hs-showcase site-showcase">
      <div className="hs-tabs hs-showcase-tabs" role="tablist" aria-label={label}>
        {items.map((it) => (
          <button
            key={it.value}
            type="button"
            role="tab"
            className="hs-tab"
            aria-selected={it.value === item.value}
            onClick={() => {
              setPage(0);
              setTab(it.value);
            }}
          >
            {it.label}
          </button>
        ))}
      </div>
      <div className="hs-showcase-window" style={{ "--hs-showcase-h": `${height}px` } as CSSProperties}>
        <div className="hs-showcase-bar">
          <span className="hs-showcase-dots" aria-hidden>
            <i />
            <i />
            <i />
          </span>
          <span className="hs-showcase-file">{ex.file}</span>
          <div className="hs-seg" role="tablist" aria-label="View">
            {(["code", "preview"] as const).map((v) => (
              <button
                key={v}
                type="button"
                role="tab"
                className="hs-seg-item"
                aria-selected={(showCode ? "code" : "preview") === v}
                disabled={v === "preview" && ex.preview == null}
                onClick={() => setView(v)}
              >
                {v === "code" ? "Code" : "Preview"}
              </button>
            ))}
          </div>
        </div>
        {showCode ? (
          <div key={`c${item.value}${n}`} className="hs-showcase-code site-showcase-code" tabIndex={0} aria-label={ex.file}>
            <Code code={ex.code} lang={ex.lang} />
          </div>
        ) : (
          <div key={`p${item.value}${n}`} className="hs-showcase-stage">
            {ex.preview}
          </div>
        )}
      </div>
      {item.examples.length > 1 && (
        <div className="hs-showcase-pager" role="group" aria-label="Example">
          {item.examples.map((e, i) => (
            <button
              key={e.file}
              type="button"
              className="hs-showcase-page"
              aria-current={i === n ? "true" : undefined}
              aria-label={`Example ${i + 1}: ${e.file}`}
              onClick={() => setPage(i)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

/** The counter app from Embed an app, as it runs: a stand-in for the embedded frame in previews. */
export function CounterPreview({ framed }: { framed?: boolean }) {
  const [n, setN] = useState(0);
  const app = (
    <div className="site-counter">
      <p>
        Clicked <span>{n}</span> times.
      </p>
      <button type="button" className="hs-btn hs-btn-secondary" onClick={() => setN(n + 1)}>
        <span className="hs-btn-label">Click</span>
      </button>
    </div>
  );
  if (!framed) return <div className="site-preview-center">{app}</div>;
  return (
    <div className="site-preview-center">
      <div className="site-frame">
        <div className="site-frame-origin">https://&lt;hash&gt;.apps.auiusercontent.com</div>
        {app}
      </div>
      <span className="site-preview-note">&lt;AppOSApp src="/hello.wbn" /&gt; on your page</span>
    </div>
  );
}
