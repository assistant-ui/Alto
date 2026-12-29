import { useState } from "react";

/** One row per moment. Without JavaScript all the moments remain visible in the original table. */
export function CompareExample({ example }: { example: Element }) {
  const report = example.getAttribute("data-example") === "report";
  const [index, select] = useState(report ? 0 : 1);
  const [[title, ...subjects], ...steps] = Array.from(example.querySelectorAll("tr"), (tr) =>
    Array.from(tr.cells, (cell) => cell.textContent.trim())
  );
  // Only enhance tables where the labels match the illustration.
  if (subjects.length !== 3 || steps.length !== (report ? 4 : 3) || steps.some((row) => row.length !== 4)) {
    return <div className="doc-table" dangerouslySetInnerHTML={{ __html: example.innerHTML }} />;
  }
  const [step, ...outcomes] = steps[index];
  return (
    <figure className="doc-tour doc-compare" data-report={report || undefined}>
      <figcaption>{title}<span>{report ? "Choose a situation. No agent will run." : "Try each step in this example."}</span></figcaption>
      <div className="compare-controls" role="group" aria-label={report ? "Choose a review situation" : "Choose a step in this example"}>
        {steps.map(([label], i) => (
          <button key={i} type="button" aria-pressed={i === index} onClick={() => select(i)}>{label}</button>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="true">
        <dl className="compare-results" aria-label={step}>
          {subjects.map((subject, i) => (
            <div key={subject}>
              <dt>
                {report ? <ReportStep column={i} /> : <Scorekeeper undo={i <= index} />}
                {subject}
              </dt>
              <dd>{outcomes[i]}</dd>
            </div>
          ))}
        </dl>
      </div>
    </figure>
  );
}

function ReportStep({ column }: { column: number }) {
  return (
    <svg className="compare-app" viewBox="0 0 86 64" fill="none" stroke="var(--fg)" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden>
      {column === 0 ? (
        <>
          <rect x="13" y="10" width="60" height="40" rx="4" fill="var(--bg)" />
          <path d="M7 50h72l-5 5H12z" fill="var(--bg)" />
          <path d="M25 23l6 5-6 5m11 0h9" />
        </>
      ) : column === 1 ? (
        <>
          <path d="M25 7h25l12 12v38H25z" fill="var(--bg)" />
          <path d="M50 7v12h12M33 28h20M33 36h20M33 44h12" />
        </>
      ) : (
        <>
          <rect x="10" y="9" width="66" height="46" rx="5" fill="var(--bg)" />
          <path d="M10 21h66M17 15h1m4 0h1" />
          <rect x="20" y="29" width="13" height="13" rx="3" fill="#a7dcf9" stroke="none" />
          <path d="M40 32h23M40 39h16" />
        </>
      )}
    </svg>
  );
}

function Scorekeeper({ undo }: { undo: boolean }) {
  return (
    <svg className="compare-app" viewBox="0 0 86 64" fill="none" aria-hidden>
      <rect x="1" y="1" width="84" height="62" rx="8" fill="var(--bg)" stroke="var(--border)" />
      <rect x="7" y="7" width="34" height="32" rx="5" fill="#ffe894" />
      <rect x="45" y="7" width="34" height="32" rx="5" fill="#a7dcf9" />
      <g textAnchor="middle" fontWeight="500">
        <text x="24" y="29" fill="#38280d" fontSize="16">2</text>
        <text x="62" y="29" fill="#19374c" fontSize="16">1</text>
        {undo && <text x="43" y="55" fontSize="11" fill="var(--fg)">Undo</text>}
      </g>
    </svg>
  );
}
