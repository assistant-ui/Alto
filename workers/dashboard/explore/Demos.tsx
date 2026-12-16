// The Demos section of the explore page: a row a step of making an app and showing it on a page (write it, pack it,
// embed it), and a dialog with that step's files in the design system's Showcase: the code, and how it runs.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Icon, Showcase } from "./ds";

const APP_HTML = `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>Counter</title>
  </head>
  <body>
    <p>Clicked <span id="n">0</span> times.</p>
    <button id="b">Click</button>
    <script>
      let n = Number(localStorage.getItem("n") ?? 0);
      const show = () => (document.getElementById("n").textContent = n);
      document.getElementById("b").onclick = () => {
        localStorage.setItem("n", ++n);
        show();
      };
      show();
    </script>
  </body>
</html>`;

const INSTALL = `npm install @assistant-ui/appos-host react react-dom
npm install -D @assistant-ui/appos vite @vitejs/plugin-react`;

const PACK = `# Turn the hello/ folder into one web bundle
npx appos-pack hello --out public/hello.wbn`;

const MAIN = `import { createRoot } from "react-dom/client";
import { AppOSApp } from "@assistant-ui/appos-host/react";

createRoot(document.getElementById("root")).render(
  <AppOSApp src="/hello.wbn" style={{ width: 400, height: 200 }} />,
);`;

const PAGE = `<!doctype html>
<html>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.jsx"></script>
  </body>
</html>`;

/** The counter app, as it runs: a stand-in for the embedded frame. `framed`: as <AppOSApp> shows it on a page. */
function Counter({ framed }: { framed?: boolean }) {
  const [n, setN] = useState(0);
  const app = (
    <div className="ex-counter">
      <p>
        Clicked <span>{n}</span> times.
      </p>
      <Button variant="secondary" onClick={() => setN(n + 1)}>
        Click
      </Button>
    </div>
  );
  if (!framed) return <div className="ex-demo-stage">{app}</div>;
  return (
    <div className="ex-demo-stage">
      <div className="ex-demo-frame">
        <div className="ex-demo-origin">https://&lt;hash&gt;.apps.auiusercontent.com</div>
        {app}
      </div>
      <span className="ex-demo-note">&lt;AppOSApp src="/hello.wbn" /&gt; on your page</span>
    </div>
  );
}

export type Demo = { slug: string; icon: string; title: string; summary: string; examples: { file: string; code: string; preview?: ReactNode }[] };

export const demos: Demo[] = [
  { slug: "write", icon: "pencil-edit-02", title: "Write an app", summary: "An app is a web page. This one is a counter in a single HTML file.", examples: [{ file: "hello/index.html", code: APP_HTML, preview: <Counter /> }] },
  {
    slug: "pack",
    icon: "file-zip",
    title: "Pack it",
    summary: "Install the packages, then turn the app's folder into one web bundle.",
    examples: [
      { file: "install.sh", code: INSTALL },
      { file: "pack.sh", code: PACK },
    ],
  },
  {
    slug: "embed",
    icon: "browser",
    title: "Embed it",
    summary: "Show the bundle on your own page. It runs in a sandbox on its own origin.",
    examples: [
      { file: "main.jsx", code: MAIN, preview: <Counter framed /> },
      { file: "index.html", code: PAGE },
    ],
  },
];

export function Demos({ label, onOpen }: { label: string; onOpen: (demo: Demo) => void }) {
  return (
    <section className="ex-explore-section" aria-labelledby="ex-demos">
      <div className="ex-explore-sechead">
        <h2 id="ex-demos">{label}</h2>
      </div>
      <ul className="ex-docs">
        {demos.map((demo) => (
          <li key={demo.slug}>
            <button type="button" className="ex-doc" aria-haspopup="dialog" onClick={() => onOpen(demo)}>
              <span className="ex-doc-icon">
                <Icon name={demo.icon} size={20} />
              </span>
              <span className="ex-doc-text">
                <span className="ex-catalog-name">{demo.title}</span>
                <span className="ex-doc-desc">{demo.summary}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The demo, in a dialog: its files, each as code and, where it shows something, as it runs. */
export function DemoViewer({ demo, onClose }: { demo: Demo | undefined; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  // The last demo stays drawn while the dialog closes.
  const last = useRef(demo);
  if (demo) last.current = demo;
  const shown = last.current;
  useEffect(() => {
    const el = dialog.current;
    if (demo && !el?.open) {
      el?.showModal();
      el?.focus();
    } else if (!demo && el?.open) el.close();
  }, [demo]);
  return (
    <dialog ref={dialog} className="ex-details ex-reader" tabIndex={-1} aria-labelledby="ex-demo-title" onClose={onClose} onClick={(e) => e.target === e.currentTarget && onClose()}>
      {shown ? (
        <article className="ex-demo">
          <header>
            <h2 id="ex-demo-title">{shown.title}</h2>
            <p>{shown.summary}</p>
          </header>
          {/* A new window a demo: each starts on its first file. */}
          <Showcase key={shown.slug} items={[{ value: shown.slug, label: shown.title, examples: shown.examples }]} height={380} label={shown.title} />
        </article>
      ) : null}
    </dialog>
  );
}
