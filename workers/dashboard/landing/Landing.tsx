// appOS's landing page, for everyone at /home (workers/dashboard/worker.ts shellFile); Home is at /. Ported from
// assistant-ui/appOS.docs (app/page.tsx, by Ellie); its docs are the appOS examples gallery's, which this links to.
import { EXAMPLES_APP } from "../src/name";
import diagram from "./hosted-vs-appos.svg?raw";
import { ButtonLink, Footer, Hero, Icon, LearnMore, NavBar, type IconName } from "./parts";
import { CounterPreview, Showcase, type ShowcaseItem } from "./Showcase";

/** The appOS examples gallery app, whose Docs section is appOS's docs: a page is #/<slug>, a heading #/<slug>/<its id>. */
const GALLERY = EXAMPLES_APP;
const DOCS = `${GALLERY}#/what-is-appos`;

const HOME = "/";
/**
 * Sign in comes back to Home, with what a signed-out link to it carried (/?install=…, sent here by worker.ts shellFile)
 * but not a sign-in's error; the shell puts a #fragment (a link's key) back as it starts (members-only.ts SIGN_IN_JS).
 */
const query = new URLSearchParams(location.search);
query.delete("error");
query.delete("error_description");
const BACK = `${HOME}${query.size ? `?${query}` : ""}`;
const SIGN_IN = `/api/auth/login?return=${encodeURIComponent(BACK)}`;
function keepHash() {
  try {
    if (location.hash) sessionStorage.setItem("appos:return-hash", JSON.stringify({ path: BACK, hash: location.hash }));
  } catch {}
}
/** Signed in with access: the worker marks the page (worker.ts landingPage), and its button opens Home. */
const SIGNED_IN = document.documentElement.hasAttribute("data-signed-in");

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

const IDEAS: { icon: IconName; title: string; text: string; href: string }[] = [
  {
    icon: "file-01",
    title: "An app is a file",
    text: "A web bundle holds the app's pages and, if it has one, its backend. Sign it and put it on any website: the sandbox checks the signature against the app's DID before it serves anything.",
    href: `${GALLERY}#/what-is-appos/an-app-is-a-file-not-a-server`,
  },
  {
    icon: "globe-02",
    title: "Files live where you choose",
    text: "Each file runs as a LiveWorker, the app's backend for that one file with its own SQLite, on the appOS cloud, a computer you own or your device.",
    href: `${GALLERY}#/what-is-appos/files-live-on-hosts-you-choose`,
  },
  {
    icon: "shield-01",
    title: "Capabilities belong to the OS",
    text: "Apps ask for a language model, voice or the microphone by type, never by provider. You approve each app once and set its daily spend limit. Apps that call AI never see your keys.",
    href: `${GALLERY}#/what-is-appos/capabilities-belong-to-the-os`,
  },
  {
    icon: "bot",
    title: "Built for people and their agents",
    text: "A file in the appOS cloud has an address. Agents reach it there, through the MCP server its LiveWorker serves or the appos CLI, after you approve the sign-in.",
    href: `${GALLERY}#/what-is-appos/built-for-people-and-their-agents`,
  },
];

const CHANGES: { title: string; text: string }[] = [
  { title: "Apps can outlive their developers", text: "If the company behind an app stops, you can fork it and keep using it." },
  { title: "You share an app like a document", text: "Send the file or a link, and it runs." },
  { title: "You can change it", text: "A bundle is the web's own HTML, CSS and JavaScript. You or your agent can edit it and run your own copy." },
  { title: "Your data stays yours", text: "It sits on a host you picked. Delete it without asking anyone." },
];

const PACKAGES = [
  {
    name: "@assistant-ui/appos",
    who: "For apps",
    text: "What an app imports: its SDK, appos() and the Next.js adapter, and pack(), which builds the app into a bundle.",
  },
  {
    name: "@assistant-ui/appos-host",
    who: "For sites",
    text: "What a site that embeds apps imports: <AppOSApp>, embedApp and ./server. The page answers each app's calls with its own services.",
  },
];

const START = [
  { title: "What is appOS", text: "An operating system on top of web app bundles.", href: `${GALLERY}#/what-is-appos` },
  { title: "Web apps as files", text: "Why an app should be a file you can keep.", href: `${GALLERY}#/web-apps-as-files` },
  { title: "Embed an app", text: "Make an app, pack it and show it on your page.", href: `${GALLERY}#/embed-an-app` },
  { title: "Spec", text: "App files, signing, updates, LiveWorkers, AI and more.", href: `${GALLERY}#/app-files` },
];

const SHOWCASE: ShowcaseItem[] = [
  { value: "write", label: "Write", examples: [{ file: "hello/index.html", code: APP_HTML, lang: "html", preview: <CounterPreview /> }] },
  {
    value: "pack",
    label: "Pack",
    examples: [
      { file: "install.sh", code: INSTALL, lang: "sh" },
      { file: "pack.sh", code: PACK, lang: "sh" },
    ],
  },
  {
    value: "embed",
    label: "Embed",
    examples: [
      { file: "main.jsx", code: MAIN, lang: "jsx", preview: <CounterPreview framed /> },
      { file: "index.html", code: PAGE, lang: "html" },
    ],
  },
];

export function Landing() {
  return (
    <>
      <NavBar
        links={[{ label: "Docs", href: DOCS }]}
        actions={
          SIGNED_IN ? (
            <ButtonLink href={HOME} size="sm">
              Open appOS
            </ButtonLink>
          ) : (
            <ButtonLink href={SIGN_IN} size="sm" onClick={keepHash}>
              Sign in
            </ButtonLink>
          )
        }
      />
      <main className="site-home">
        <Hero
          eyebrow="Web apps as files"
          title="Meet appOS"
          description="A home screen for web apps. Open an app from a link, keep a copy, and choose where your files live."
          actions={
            <>
              <ButtonLink href={DOCS} variant="primary">
                Read the docs
              </ButtonLink>
              <ButtonLink href={`${GALLERY}#/embed-an-app`} variant="secondary">
                Embed an app
              </ButtonLink>
            </>
          }
        >
          <Showcase items={SHOWCASE} height={400} label="Make an app and embed it" />
        </Hero>
        <section className="site-section" aria-labelledby="split">
          <header className="site-section-head">
            <h2 id="split">The stack, split the other way</h2>
            <p>
              Today a developer hosts the app and so holds the data. In appOS the developer ships a file, you pick where
              the data lives, and the OS provides what every app needs.
            </p>
          </header>
          <div className="site-ideas">
            {IDEAS.map((idea) => (
              <article key={idea.title} className="site-idea">
                <span className="site-idea-icon">
                  <Icon name={idea.icon} size={20} />
                </span>
                <h3>{idea.title}</h3>
                <p>{idea.text}</p>
                <LearnMore href={idea.href} />
              </article>
            ))}
          </div>
        </section>

        <section className="site-section" aria-labelledby="compare">
          <header className="site-section-head">
            <h2 id="compare">Hosted web apps and appOS</h2>
            <p>The same app, with the servers, the keys and your data moved to where they belong.</p>
          </header>
          <figure className="diagram site-diagram" dangerouslySetInnerHTML={{ __html: diagram }} />
        </section>

        <section className="site-section site-split" aria-labelledby="changes">
          <header className="site-section-head site-section-head-start">
            <h2 id="changes">What changes</h2>
            <p>Desktop apps used to be files next to your documents. appOS brings that back, as safe as opening a website.</p>
            <LearnMore href={`${GALLERY}#/web-apps-as-files`}>Web apps as files</LearnMore>
          </header>
          <ul className="site-rows">
            {CHANGES.map((c) => (
              <li key={c.title}>
                <span className="site-row-title">{c.title}</span>
                <span className="site-row-desc">{c.text}</span>
              </li>
            ))}
          </ul>
        </section>

        <section className="site-section" aria-labelledby="packages">
          <header className="site-section-head">
            <h2 id="packages">Two packages</h2>
            <p>Apps depend on one, sites that embed them on the other.</p>
          </header>
          <div className="site-packages">
            {PACKAGES.map((p) => (
              <article key={p.name} className="site-package">
                <span className="site-package-who">{p.who}</span>
                <code className="site-package-name">{p.name}</code>
                <p>{p.text}</p>
                <LearnMore href={`https://www.npmjs.com/package/${p.name}`} external>
                  View on npm
                </LearnMore>
              </article>
            ))}
          </div>
        </section>

        <section className="site-section" aria-labelledby="start">
          <header className="site-section-head">
            <h2 id="start">Where to start</h2>
          </header>
          <ul className="site-start">
            {START.map((s) => (
              <li key={s.title}>
                <a href={s.href}>
                  <span className="site-start-icon">
                    <Icon name="book-open-01" />
                  </span>
                  <span className="site-start-text">
                    <span className="site-row-title">{s.title}</span>
                    <span className="site-row-desc">{s.text}</span>
                  </span>
                  <Icon name="arrow-right-01" className="site-start-arrow" />
                </a>
              </li>
            ))}
          </ul>
        </section>
      </main>
      <Footer
        description="A home screen for web apps. Open an app from a link, keep a copy, and choose where your files live."
        columns={[
          {
            title: "Learn",
            links: [
              { label: "What is appOS", href: `${GALLERY}#/what-is-appos` },
              { label: "Web apps as files", href: `${GALLERY}#/web-apps-as-files` },
              { label: "Embed an app", href: `${GALLERY}#/embed-an-app` },
              { label: "Examples", href: GALLERY },
            ],
          },
          {
            title: "Reference",
            links: [
              { label: "File format", href: `${GALLERY}#/file-format` },
              { label: "Spec", href: `${GALLERY}#/app-files` },
              { label: "Essays", href: `${GALLERY}#/lowering-the-cost-of-hosting-apps` },
            ],
          },
          {
            title: "Packages",
            links: [
              { label: "appos", href: "https://www.npmjs.com/package/@assistant-ui/appos", external: true },
              { label: "appos-host", href: "https://www.npmjs.com/package/@assistant-ui/appos-host", external: true },
            ],
          },
        ]}
        note="Apps you can keep, on hosts you choose"
      />
    </>
  );
}
