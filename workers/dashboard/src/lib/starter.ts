// What a new dev app starts as (dev-apps.ts templateFiles, the html template): a welcome page that says how a dev app
// works and what the Developer page does with it, written so that every part is something to read, try or delete.
// What it claims is what the workspace does (pages/DevWorkspace.tsx, pages/Dev.tsx): change one, change the other.

/** Whether an app's page is still the welcome page, or not written yet: nothing of the app's own to show. */
export const isStarter = (index: string | undefined) => !index || index.includes("This page is a starting point.");

/** The welcome page's files. `title` is the app's name, already safe to put in HTML. */
export function starterFiles(title: string): Record<string, string> {
  return {
    "/index.html": `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <meta name="color-scheme" content="light dark" />
    <link rel="stylesheet" href="/style.css" />
  </head>
  <body>
    <!-- This page is a starting point. Read it, try it, then replace everything inside <main> with your app. -->
    <main>
      <header>
        <p class="eyebrow">New app</p>
        <h1>${title}</h1>
        <p class="lede">
          Your app is running. This page is what it starts as: three small files you can read, change and replace.
          None of it is needed, so delete whatever you don't want.
        </p>
      </header>

      <section>
        <h2>How it works</h2>
        <p>
          An app is a folder of text files: HTML, CSS and JavaScript modules. There is no build step and nothing to
          install. The files run as they are written.
        </p>
        <p>
          The Code panel holds the files, and the app runs beside it. Change a file, stop typing, and it saves and
          the app reloads.
        </p>
      </section>

      <section>
        <h2>Try it</h2>
        <ol>
          <li>Open <code>index.html</code> and change the heading at the top of this page.</li>
          <li>Open <code>style.css</code> and set <code>--solid</code>, the button's colour, to another one.</li>
          <li>Open <code>main.js</code> and change what the button below does.</li>
        </ol>
        <div class="demo">
          <button id="count" type="button">Clicked 0 times</button>
          <p>This button is <code>main.js</code> at work. Each click also writes a line to Logs.</p>
        </div>
      </section>

      <section>
        <h2>The files</h2>
        <dl>
          <div>
            <dt><code>index.html</code></dt>
            <dd>The page. It is the file the app opens first.</dd>
          </div>
          <div>
            <dt><code>style.css</code></dt>
            <dd>How the page looks, in light and in dark. It starts as a small copy of appOS's own look.</dd>
          </div>
          <div>
            <dt><code>main.js</code></dt>
            <dd>What the page does. It is a module, so it can import other files you add.</dd>
          </div>
          <div>
            <dt><code>favicon.svg</code></dt>
            <dd>The app's icon, if it has one. Without this file, the app shows the first letter of its name.</dd>
          </div>
        </dl>
      </section>

      <section>
        <h2>What you can do</h2>
        <dl>
          <div>
            <dt>Ask the assistant</dt>
            <dd>
              Say what you want and it writes the files for you. It can read what the app logs, so it can fix what
              breaks.
            </dd>
          </div>
          <div>
            <dt>Add files</dt>
            <dd>
              Choose New file in the file list. A path makes its folders: <code>parts/list.js</code> puts
              <code>list.js</code> in a folder called <code>parts</code>.
            </dd>
          </div>
          <div>
            <dt>Read the logs</dt>
            <dd>
              What the app writes with <code>console.log</code> shows in Logs. The panel opens by itself when there
              is an error.
            </dd>
          </div>
          <div>
            <dt>Use a library</dt>
            <dd>
              An import by name, such as <code>react</code>, needs an import map in <code>index.html</code> that says
              where the module is, for example on <code>https://esm.sh</code>.
            </dd>
          </div>
          <div>
            <dt>Rename and reload</dt>
            <dd>Click the app's name to rename it. Reload starts the app over at its first page.</dd>
          </div>
          <div>
            <dt>Put it on your home screen</dt>
            <dd>
              Under More, Add to home screen installs a copy beside your other apps. Keep working here, then choose
              Update home screen app to send it your changes.
            </dd>
          </div>
        </dl>
      </section>

      <section>
        <h2>Good to know</h2>
        <ul>
          <li>Files are text. Draw pictures as SVG.</li>
          <li>This draft is kept in this browser. Clearing the browser's data for appOS removes it.</li>
          <li>The home screen copy keeps its own data, apart from what the app keeps while it runs here.</li>
          <li>
            What an app puts in <code>localStorage</code> or IndexedDB is a cache, and some browsers empty it when
            they quit. Keep there only what the app can make again.
          </li>
        </ul>
      </section>

      <footer>
        <h2>Start building</h2>
        <p>
          Delete everything inside <code>&lt;main&gt;</code> in <code>index.html</code> and write your own page, or
          ask the assistant to replace this page with what you have in mind.
        </p>
      </footer>
    </main>
    <script type="module" src="/main.js"></script>
  </body>
</html>
`,
    "/main.js": `// main.js runs when the page loads. It is a module, so it can import other files you add:
//   import { greet } from "./greet.js";

const button = document.getElementById("count");
let clicks = 0;

button.addEventListener("click", () => {
  clicks += 1;
  button.textContent = "Clicked " + clicks + (clicks === 1 ? " time" : " times");
  // What the app writes to the console shows in the Logs panel.
  console.log("Clicked", clicks);
});

console.log(${JSON.stringify(`${title} started`)});
`,
    "/style.css": `/* A small copy of appOS's own look: its colours, corners, type and button. Change any of it. */
:root {
  color-scheme: light dark;

  /* Colours. The second set, below, is for dark. */
  --bg: #ffffff;
  --fg: #171717;
  --muted: #686868;
  --ink-subtle: #737373;
  --border: #e6e6e6;
  --fill: #f5f5f5;
  --solid: #303030;

  /* Corners. */
  --radius-xs: 5px;
  --radius-lg: 16px;
  --radius-full: 9999px;

  /* Type: two families, three weights, four sizes. */
  --font-sans: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif;
  --font-mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
  --weight-medium: 400;
  --weight-bold: 450;
  --weight-extra-bold: 500;
  --text-caption: 12px;
  --text-ui: 13px;
  --text-body: 14px;
  --text-title: 24px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0a0a0a;
    --fg: #ededed;
    --muted: #8f8f8f;
    --ink-subtle: #a3a3a3;
    --border: #262626;
    --fill: #1a1a1a;
    --solid: #ededed;
  }
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  padding: 48px 24px 72px;
  background: var(--bg);
  color: var(--fg);
  font-family: var(--font-sans);
  font-size: var(--text-body);
  font-weight: var(--weight-medium);
  line-height: 1.5;
  -webkit-font-smoothing: antialiased;
}

main {
  max-width: 600px;
  margin: 0 auto;
}

h1,
h2,
p,
ol,
ul,
dl,
dd {
  margin: 0;
}

/* The page's head: a quiet label, the title, a line about it. */
.eyebrow {
  color: var(--ink-subtle);
  font-size: var(--text-ui);
  line-height: 18px;
}

h1 {
  margin-top: 2px;
  font-size: var(--text-title);
  line-height: 32px;
  font-weight: var(--weight-medium);
  letter-spacing: -0.01em;
}

.lede {
  margin-top: 4px;
  color: var(--muted);
}

/* A section: a line over it, a small bold heading, quiet text. */
section,
footer {
  margin-top: 32px;
  padding-top: 24px;
  border-top: 1px solid var(--border);
}

h2 {
  font-size: var(--text-body);
  line-height: 20px;
  font-weight: var(--weight-bold);
}

section p,
footer p,
ol,
ul,
dl {
  margin-top: 8px;
  color: var(--muted);
}

ol,
ul {
  padding-left: 20px;
}

li + li {
  margin-top: 4px;
}

/* A list of names and what each is: rows with a line between them. */
dl > div {
  display: grid;
  grid-template-columns: 180px 1fr;
  gap: 2px 16px;
  padding: 10px 0;
}

dl > div + div {
  border-top: 1px solid var(--border);
}

dt {
  color: var(--fg);
}

code {
  padding: 1px 5px;
  border-radius: var(--radius-xs);
  background: var(--fill);
  color: var(--fg);
  font-family: var(--font-mono);
  font-size: var(--text-caption);
}

/* A place to try something: a dashed box. */
.demo {
  margin-top: 16px;
  padding: 16px;
  display: flex;
  align-items: center;
  gap: 16px;
  border: 1px dashed var(--border);
  border-radius: var(--radius-lg);
}

.demo p {
  margin: 0;
  font-size: var(--text-ui);
  line-height: 18px;
}

/* The button: a dark pill. */
button {
  flex: none;
  min-height: 32px;
  padding: 6px 16px;
  border: 0;
  border-radius: var(--radius-full);
  background: var(--solid);
  color: var(--bg);
  font-family: inherit;
  font-size: var(--text-ui);
  line-height: 18px;
  font-weight: var(--weight-bold);
  cursor: pointer;
  transition: background-color 150ms ease-in-out;
}

button:hover {
  background: var(--fg);
}

button:focus-visible {
  outline: 2px solid var(--fg);
  outline-offset: 2px;
}

/* A phone: the two columns become one, and the button sits over its line. */
@media (max-width: 520px) {
  body {
    padding: 32px 20px 56px;
  }

  dl > div {
    grid-template-columns: 1fr;
  }

  .demo {
    flex-direction: column;
    align-items: flex-start;
  }
}
`,
  };
}
