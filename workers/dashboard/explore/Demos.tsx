// The demos, under the docs (Docs.tsx): a carousel, a card a step of making an app and showing it on a
// page (write it, pack it, embed it). A card shows the step three ways: how it runs (Preview), its files (Code: the
// file tree beside the open file, the design system's AppExample) and what to ask a coding agent for it (Source).
import { useState, type ReactNode } from "react";
import { Carousel } from "./Carousel";
import { AppExample, Button, Icon, Message, SegmentedControl } from "./ds";
import type { Strings } from "./strings";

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

const INSTALL = `npm install @alto-os/host react react-dom
npm install -D @alto-os/sdk vite @vitejs/plugin-react`;

const PACK = `# Turn the hello/ folder into one web bundle
npx alto-sdk pack hello --out public/hello.wbn`;

const MAIN = `import { createRoot } from "react-dom/client";
import { AltoApp } from "@alto-os/host/react";

createRoot(document.getElementById("root")).render(
  <AltoApp src="/hello.wbn" style={{ width: 400, height: 200 }} />,
);`;

const PAGE = `<!doctype html>
<html>
  <body>
    <div id="root"></div>
    <script type="module" src="/main.jsx"></script>
  </body>
</html>`;

/** The counter app, as it runs: a stand-in for the embedded frame. `framed`: as <AltoApp> shows it on a page. */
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
      <span className="ex-demo-note">&lt;AltoApp src="/hello.wbn" /&gt; on your page</span>
    </div>
  );
}

/** `prompt`: what a coding agent is asked for it. `preview`: how it runs, for a step that shows something. */
export type Demo = { slug: string; icon: string; title: string; summary: string; prompt: string; files: { path: string; code: string }[]; preview?: ReactNode };

export const demos: Demo[] = [
  {
    slug: "write",
    icon: "pencil-edit-02",
    title: "Write an app",
    summary: "An app is a web page. This one is a counter in a single HTML file.",
    prompt: "Make a counter app as a single HTML file, hello/index.html: a button, and the count kept in localStorage.",
    files: [{ path: "hello/index.html", code: APP_HTML }],
    preview: <Counter />,
  },
  {
    slug: "pack",
    icon: "file-zip",
    title: "Pack it",
    summary: "Install the packages, then turn the app's folder into one web bundle.",
    prompt: "Pack the hello folder into a .wbn with Alto, without a bundler: alto-sdk pack from @alto-os/sdk.",
    files: [
      { path: "install.sh", code: INSTALL },
      { path: "pack.sh", code: PACK },
    ],
  },
  {
    slug: "embed",
    icon: "browser",
    title: "Embed it",
    summary: "Show the bundle on your own page. It runs in a sandbox on its own origin.",
    prompt: "Show /hello.wbn on this page with <AltoApp> from @alto-os/host/react.",
    files: [
      { path: "main.jsx", code: MAIN },
      { path: "index.html", code: PAGE },
    ],
    preview: <Counter framed />,
  },
];

type View = "preview" | "code" | "source";

/** Where a demo is: its card under the docs. */
const cardId = (demo: Demo) => `ex-demo-${demo.slug}`;
export const demoPath = (demo: Demo) => `/docs#${cardId(demo)}`;

export function Demos({ t }: { t: Strings }) {
  return (
    // No mouse drag: a card's code is text to select.
    <Carousel id="ex-demos" label={t.demos} t={t} className="ex-demo-cards" drag={false}>
      {demos.map((demo) => (
        <DemoCard key={demo.slug} demo={demo} t={t} />
      ))}
    </Carousel>
  );
}

function DemoCard({ demo, t }: { demo: Demo; t: Strings }) {
  const views: View[] = demo.preview ? ["preview", "code", "source"] : ["code", "source"];
  const [view, setView] = useState<View>(views[0]!);
  return (
    <li id={cardId(demo)} className="ex-demo-card">
      <header>
        <span className="ex-doc-icon">
          <Icon name={demo.icon} size={20} />
        </span>
        <div className="ex-demo-card-id">
          <h3>{demo.title}</h3>
          <p>{demo.summary}</p>
        </div>
        <SegmentedControl label={demo.title} value={view} onChange={(value) => setView(value as View)} options={views.map((value) => ({ value, label: t[value] }))} />
      </header>
      <div className="ex-demo-window">
        {/* The design system's AppExample without its own two tabs (explore.css hides its bar): its app side is the
            preview, its source side the code. It stays mounted under Source, so the open file and the count hold. */}
        <div hidden={view === "source"}>
          <AppExample files={demo.files} value={view === "preview" ? "app" : "source"} height={360} label={demo.title}>
            {demo.preview}
          </AppExample>
        </div>
        {view === "source" ? (
          <div className="ex-demo-source">
            <span className="ex-demo-note">{t.askAgent}</span>
            <Message role="user">{demo.prompt}</Message>
          </div>
        ) : null}
      </div>
    </li>
  );
}
