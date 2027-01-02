// The Code tab and ZIPs use versions installed and built from npm. A workspace bump
// can reach the website before npm finishes publishing that version.
// `sdk` and `statewire` go together: npm installs them in one project only when that SDK's peerDependencies take that Statewire.
export const versions = { sdk: "0.0.22", statewire: "0.39.4", shell: "0.0.17" } as const;

/** A page's text with these versions in place of `{{versions.sdk}}` and the others. A minimum ("0.0.10 or later") stays written by hand. */
export const withVersions = (text: string) =>
  text.replace(/\{\{versions\.(\w+)\}\}/g, (whole, name: string) => {
    if (!Object.hasOwn(versions, name)) throw new Error(`docs: ${whole} names no version`);
    return versions[name as keyof typeof versions];
  });

/** Tutorials with downloadable starter files. The website checks this list when it builds the projects. */
export const starters = [
  "build-in-alto", "local-development", "nextjs-app", "live-files", "move-a-file", "statewire", "mcp", "agent-results", "embed-an-app", "provide-ai",
] as const;
export type Starter = (typeof starters)[number];
export const timetable = "/explore/docs/Timetable.pdf";
export const projectUrl = (slug: string) => `/explore/docs/projects/alto-${slug}.zip`;

export function published(text: string) {
  return text.replace(/"(@alto-os\/(sdk|shell))":\s*"workspace:\*"/g, (_, name: string, which: keyof typeof versions) => `"${name}": "${versions[which]}"`);
}

/** The same steps appear on the site, in the ZIP’s README and on the gallery’s Get project tab. */
export function projectSteps(slug: string, host: boolean, readme: string) {
  const run = host
    ? `Use Node.js 22.18 or later and npm on macOS or Linux. Open a terminal in the unzipped \`alto-${slug}\` folder.

\`\`\`sh
npm --prefix app install
npm --prefix host install
npm --prefix host run dev
\`\`\`

Open the local URL Vite prints. The site in \`host/\` builds and embeds the app in \`app/\`. The sandbox needs a network connection. After editing the app, restart the last command to refresh the bundle.`
    : `Use Node.js 22.18 or later and npm. Open a terminal in the unzipped \`alto-${slug}\` folder.

\`\`\`sh
cd app
npm install
npm run build
\`\`\`

The build writes \`alto-${slug}/app/dist/app.wbn\`. To preview it, install the [Alto CLI](#/cli/install). Stay in \`app/\` and run \`alto dev . --no-build\`. Open the private link it prints on this computer.`;
  const tryIt = readme.split(/^## Notes$/m)[0]!.split(/^## Try it$/m)[1]?.trim();
  const steps = [`## Run locally\n\n${run}`, ...(tryIt ? [`## Try it\n\n${tryIt}`] : [])];
  return steps.join("\n\n");
}

/** One or two files explain the feature. The whole app and site are in the ZIP. */
const HIGHLIGHTS: Record<string, string[]> = {
  hello: ["app/vite.config.ts"],
  nextjs: ["app/next.config.ts"],
  pack: ["app/package.json"],
  "without-react": ["host/src/host.ts", "app/main.ts"],
  "error-reports": ["host/api/reports.ts"],
  screens: ["host/src/screen.ts", "app/open.tsx"],
  ai: ["host/src/host.tsx", "app/main.tsx"],
  "ai-gateway": ["host/src/host.tsx", "host/api/ai.ts"],
  assistant: ["app/public/manifest.webmanifest", "app/main.tsx"],
};

export const exampleHighlights = (slug: string) => HIGHLIGHTS[slug] ?? ["host/src/host.tsx"];
