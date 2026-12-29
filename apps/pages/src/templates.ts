// The pages a person can start from: each a name, an icon and what it is for, and its writing as lines of Markdown
// (clip.ts reads a line as a block, the same way it reads pasted lines). A list's mark alone ("-", "1.", "- [ ]") is an
// empty row of that list, and an empty line an empty line of text to write on. They are about Alto, filled in, so that each
// shows what a page can be: Scorekeeper, the app the guides make, is the one they plan, launch and decide about. Picking one
// fills an empty page, or starts a new page when this one has writing on it (main.tsx). Alto shows them on the app's start page too, by their names
// in the manifest's alto.templates.
import { fenceAt, fromText, type Loose } from "./clip";
import { PIECES } from "./pieces";

export interface Template {
  name: string;
  /** One emoji: the page's icon. */
  icon: string;
  about: string;
  text: string;
  /** Makes the page a skill (doc.ts Page.skill), with this for what it does and when to use it. */
  skill?: string;
  /** The files of a sandbox page, which its examples draw from. */
  files?: Record<string, string>;
}

/** A sandbox page to start from: two components and their styles, written about with each of them live. */
export const PROJECT: Template = {
  name: "Design system",
  icon: "🎨",
  about: "Your components live in a document, all from one set of files.",
  text: `Write about your components here, with each one live beside the words. **Run** at the top starts them all.
> [!TIP] The page's **Code** tab has the files every example uses: change one there and it changes everywhere. Type \`/\` and a component's name to add an example of it.
## Button
For the one thing to do next. Use \`quiet\` for everything beside it.
\`\`\`tsx example
<Button>Save</Button>
<Button tone="quiet">Cancel</Button>
<Button disabled>Saved</Button>
\`\`\`
## Card
A few things that belong together.
\`\`\`tsx example
<Card title="Lisbon" about="Four nights in May">
  <Button>Book</Button>
</Card>
\`\`\`
`,
  files: {
    "button.tsx": `import type { ComponentProps } from "react";

export function Button({ tone = "solid", ...props }: ComponentProps<"button"> & { tone?: "solid" | "quiet" }) {
  return <button type="button" className={\`button is-\${tone}\`} {...props} />;
}
`,
    "card.tsx": `import type { ReactNode } from "react";

export function Card({ title, about, children }: { title: string; about?: string; children?: ReactNode }) {
  return (
    <section className="card">
      <h3>{title}</h3>
      {about && <p>{about}</p>}
      {children}
    </section>
  );
}
`,
    "styles.css": `:root {
  --ink: light-dark(#171717, #f5f5f5);
  --quiet: light-dark(#f0f0f0, #333333);
  --ground: light-dark(#ffffff, #262626);
  --line: light-dark(#e5e5e5, #404040);
  --round: 10px;
}

.button {
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--round);
  background: var(--quiet);
  color: var(--ink);
  font: inherit;
  cursor: pointer;
}
.button.is-solid {
  background: var(--ink);
  color: var(--ground);
}
.button:disabled {
  opacity: 0.4;
  cursor: default;
}

.card {
  width: 260px;
  padding: 16px;
  border: 1px solid var(--line);
  border-radius: calc(var(--round) + 6px);
}
.card h3,
.card p {
  margin: 0 0 4px;
}
.card p {
  margin-bottom: 16px;
  opacity: 0.6;
}
`,
  },
};

export const TEMPLATES: Template[] = [
  {
    name: "Meet Alto",
    icon: "👋",
    about: "What Alto is and what to try first, on one page.",
    text: `> [!NOTE] **In one sentence:** Alto is a desktop in your browser, where every app is a file, and so is everything you make.
## What's different
Most web apps keep your work on their own servers. In Alto, an app is a screen over files you own.
| | Most web apps | Alto |
| --- | --- | --- |
| The app | A site someone hosts | One file you can send |
| What you make | Rows in their database | A file of its own |
| Working together | An account for each app | One account, and each file has its own people |
| Your agent | Needs an integration | Opens the same file you do |
## Try it
1. Open [Explore](https://alto-os.com/explore) and add **Canvas** to Home.
2. Start a board and draw on it. It's a file now: find it in **Library**.
3. Sign in, choose **Share** and invite someone. You see each other draw.
4. Ask **Chat** for an app that doesn't exist yet.
> Make a two-player scorekeeper, with a big +1 for each player and Undo.
## What people make with it
- **Pages** to write on, like this one
- **Canvas** boards to think on, and **Slides** to present
- **Stickies** for what you'd forget
- **Community**, a place to talk that is one file
- An app of their own, sent to a friend like a photo
## Made for agents too
Connect the assistant you already use to a file. It works in there beside you, through the app's own tools, and you choose which files it can open.
## Good to know
> [!WARNING] Alto is a developer preview, so things change. Keep a copy of anything you can't replace.
- An account is free for now, and signing in includes joining Alto's Discord.
- AI is optional. It runs on your own key, and your provider bills you for it.
## Read more
- [Make your first board](https://alto-os.com/docs/first-board)
- [Web apps as files](https://alto-os.com/docs/web-apps-as-files)
- [Make an app with Chat](https://alto-os.com/docs/make-an-app)
- [Connect an agent to a file](https://alto-os.com/docs/connect-an-agent)`,
  },
  {
    name: "Guide to Pages",
    icon: "📖",
    about: "Everything Pages does, on one page you can try things out on.",
    text: `Pages is a page of writing per file. This page is the guide: everything the app does, in one place. It is a page like any other, so try things out right here.
## Writing
Click anywhere and type. **Enter** starts a new block: a paragraph, a heading, a row of a list, a quote, a code block, a sandbox, a table or a divider.
- Type \`/\` for commands: a menu of every kind of block in its sections, with Ask Pages, a new subpage, a link to another of your pages and Templates at its top.
- Type \`@\` to tag someone the page is shared with, to add a date, or to link to a page, a file, an app or a chat by its name.
- Markdown works as you type. At the start of a line, then a space: \`#\` for a heading, \`-\` for a bullet, \`1.\` for a number, \`[ ]\` for a to-do, \`>\` for a quote. Three backticks make a code block and \`---\` a divider.
- Select some words and a bar appears: **bold**, *italic*, <u>underline</u>, ~~strikethrough~~, ==highlight==, \`code\` and [links](https://alto-os.com), and the letter **A** gives them <color blue>a color</color> or <bg green>a ground</bg>.
## Blocks
- [x] Tick a to-do by clicking its box, like this one
- [ ] Hover over a block and drag the grip at its left to move it
- [ ] Click the grip for Turn into, Duplicate and Delete
- **Tab** sets a list's row in
  - like this, and **Shift Tab** brings it back out.
> A quote stands apart from the rest, with a line beside it.
> [!NOTE] A **callout** is a note that stands out, on a ground of its own. Its grip's menu gives it a background and a text color, and a press on its icon picks another.
\`\`\`
Code keeps its spacing and its letters.
const pages = "one per file";
\`\`\`
**Math** is an equation written in LaTeX. Click it to see what it is written with.
$$x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}$$
A **sandbox** is a small web app in files. **Preview** shows its page; **Code** shows its files as a tree, beside the one that is open. It is drawn without its scripts until you press **Run**. This one is a little app with the files an Alto app has: its manifest, its page, its styles, its script and its icon.
\`\`\`json sandbox manifest.json
{
  "name": "Checklist",
  "description": "A list of things to do, one list per file.",
  "start_url": "/",
  "display": "standalone",
  "icons": [{ "src": "/icon.svg", "sizes": "any", "type": "image/svg+xml" }],
  "alto": {
    "apis": ["files"],
    "extension": "checklist"
  }
}
\`\`\`
\`\`\`html sandbox index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Checklist</title>
    <link rel="icon" href="icon.svg">
    <link rel="stylesheet" href="src/styles.css">
  </head>
  <body>
    <header>
      <img src="icon.svg" alt="" width="28" height="28">
      <h1>Checklist</h1>
      <output id="left">2 left</output>
    </header>
    <ul id="list">
      <li><label><input type="checkbox" checked> Draw the icon</label></li>
      <li><label><input type="checkbox"> Write the page</label></li>
      <li><label><input type="checkbox"> Publish it to Alto</label></li>
    </ul>
    <form id="add">
      <input name="what" placeholder="Add something to do" autocomplete="off">
      <button>Add</button>
    </form>
    <script src="src/main.js"></script>
  </body>
</html>
\`\`\`
\`\`\`svg sandbox icon.svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="15" fill="#3b66bf"/>
  <path d="M19 33l9 9 17-19" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>
\`\`\`
\`\`\`js sandbox src/main.js
// An Alto app is a page like this one, and a small backend that keeps each of its files.
// This demo has no backend: its list lives in the page, and is gone when the page is.
const list = document.querySelector("#list");
const left = document.querySelector("#left");

function count() {
  const n = list.querySelectorAll("input:not(:checked)").length;
  left.textContent = n ? n + " left" : "All done";
}

list.addEventListener("change", count);

document.querySelector("#add").addEventListener("submit", (event) => {
  event.preventDefault();
  const what = event.target.what.value.trim();
  if (!what) return;
  const box = Object.assign(document.createElement("input"), { type: "checkbox" });
  const label = document.createElement("label");
  label.append(box, " " + what);
  list.append(document.createElement("li"));
  list.lastChild.append(label);
  event.target.reset();
  count();
});

count();
\`\`\`
\`\`\`css sandbox src/styles.css
:root {
  --ink: light-dark(#171717, #ededed);
  --quiet: light-dark(#8f8f8f, #8f8f8f);
  --ground: light-dark(#f4f4f4, #ffffff12);
}
body {
  margin: 0;
  padding: 20px 24px;
  color: var(--ink);
  font: 14px/20px system-ui, sans-serif;
}
header {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 12px;
}
h1 {
  flex: 1;
  margin: 0;
  font-size: 17px;
  font-weight: 500;
}
output {
  color: var(--quiet);
  font-size: 13px;
}
ul {
  margin: 0 0 12px;
  padding: 0;
  list-style: none;
}
label {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 36px;
  padding: 0 10px;
  border-radius: 10px;
}
label:hover {
  background: var(--ground);
}
label:has(:checked) {
  color: var(--quiet);
  text-decoration: line-through;
}
input[type="checkbox"] {
  width: 16px;
  height: 16px;
  margin: 0;
  accent-color: #3b66bf;
}
form {
  display: flex;
  gap: 8px;
}
form input {
  flex: 1;
  height: 36px;
  padding: 0 12px;
  border: 0;
  border-radius: 10px;
  outline: 0;
  background: var(--ground);
  color: inherit;
  font: inherit;
}
button {
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: var(--ink);
  color: light-dark(#ffffff, #171717);
  font: 500 14px/20px system-ui, sans-serif;
}
\`\`\`
A **table** is rows of cells with headings over them. Click a cell and type; **Tab** goes to the next one. The grips on its edge insert, move and delete rows and columns, and the bars at its right and under it add one.
| Block | Type this | Good for |
| --- | --- | --- |
| Heading | # | A section's name |
| To-do | [ ] | What is left to do |
| Table | /table | Things with the same parts |
---
## Highlighting blocks
Drag from the empty space beside the page to draw a band over several blocks. The same bar comes up for all of them, with Duplicate and Delete. **Backspace** deletes them, **Esc** lets go, and copying takes them whole.
## The page itself
- **Title, icon and cover.** Hover just above the title for Add icon and Add cover. An icon is an emoji or one of the drawn icons. Add details puts the page's tags, when it was made and its author under the title. A cover can move: turn on Motion where you pick it.
- **Pin.** A pinned page comes first in your list of pages.
- **Headings.** The dashes at the right edge are this page's headings. Hover to see their names, and click one to go there.
- **Undo** takes back your last edit. **Redo** puts it back. Everyone on the page sees the result. Reloading or closing the page clears these steps.
## The bar
- **The sidebar button**, at the far left, lists all your pages, each with a menu of its own. Click one to open it.
- **The page's name** opens the menu for starting a new page, renaming or duplicating this one, and finding commands.
- **Download** in that menu lets you save the writing as Markdown, a web page or plain text. These copies leave out comments. To edit the writing in another page, choose **Import** on a blank page and pick the Markdown file.
- **Comments**, beside it, lists the page's comment threads. To comment, select some words and choose Comment in the bar that appears. The words stay marked, and a press on them, or on the face beside them, opens the thread right there.
**Settings** has text size, full width, spell check, the glass look and the dark theme, with Clear page and Delete page at the bottom.
- **The faces** at the far right are who has the page open right now. Click them to see who is who.
- **Share** lets the owner invite people as viewers or editors and choose who can open a link.
## Templates
An empty page offers **Templates** and **Import**. Each template is shown as the page it makes. On an empty page a template fills that page; on a page with writing it opens a new one. Typing \`/templates\` opens them too.
## App info
The app's icon at the bottom left opens App info: what Pages is, who it is by, what it may use and where its updates come from.
## Ask Pages
Choose the **eyes at the bottom right** to ask about this page. If you can edit it, try “Turn this list into a table.” Everyone on the page sees the change. Viewers can ask questions.
Select some words to show what you mean by “this”. Your AI provider can still receive the whole page, including code and comments, even resolved ones. The provider charges for use.
Type \`@\` or press **+** to mention someone or include a file, page, app or chat.
## Together
You can see each other type. Pages combines edits to different parts of a paragraph. If you both rewrite the same words, you may see two versions, one below the other. Agree on the wording and delete the extra line. An agent can replace a whole block at once.
## Every command
Press **⌘ /** (Ctrl / on Windows) for the full list of commands and keyboard shortcuts.`,
  },
  {
    name: "App plan",
    icon: "🚀",
    about: "An app to make for Alto: what it does, a version to play with, and what's left.",
    text: `> [!NOTE] **In one sentence:** Scorekeeper keeps the score of any two-player game, so nobody has to remember it.
## Try the first version
Press **Run**, then give Ada two points and Jo one. The **Code** tab has its files, and you can change them right here.
\`\`\`html sandbox index.html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <title>Scorekeeper</title>
    <link rel="stylesheet" href="styles.css">
  </head>
  <body>
    <main>
      <section>
        <h2>Ada</h2>
        <output>0</output>
        <button class="add" aria-label="Add a point for Ada">+1</button>
      </section>
      <section>
        <h2>Jo</h2>
        <output>0</output>
        <button class="add" aria-label="Add a point for Jo">+1</button>
      </section>
    </main>
    <footer>
      <button id="undo" disabled>Undo</button>
      <button id="again" disabled>New game</button>
    </footer>
    <script src="main.js"></script>
  </body>
</html>
\`\`\`
\`\`\`js sandbox main.js
// Every point of the game, in order: 0 for Ada, 1 for Jo. The score is counted from it, so Undo only takes the last one off.
let points = [];

const players = [...document.querySelectorAll("section")];
const undo = document.querySelector("#undo");
const again = document.querySelector("#again");

function show() {
  const scores = players.map((_, i) => points.filter((p) => p === i).length);
  players.forEach((player, i) => {
    player.querySelector("output").textContent = scores[i];
    player.classList.toggle("ahead", scores[i] > scores[1 - i]);
  });
  undo.disabled = again.disabled = !points.length;
}

players.forEach((player, i) => {
  player.querySelector(".add").addEventListener("click", () => {
    points.push(i);
    show();
  });
});
undo.addEventListener("click", () => {
  points.pop();
  show();
});
again.addEventListener("click", () => {
  points = [];
  show();
});
\`\`\`
\`\`\`css sandbox styles.css
:root {
  --ink: light-dark(#171717, #ededed);
  --ground: light-dark(#f4f4f4, #ffffff12);
  --ahead: light-dark(#dfe8fb, #2c4374);
}
body {
  margin: 0;
  padding: 20px;
  color: var(--ink);
  font: 14px/20px system-ui, sans-serif;
}
main {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
section {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 20px;
  border-radius: 16px;
  background: var(--ground);
  transition: background 0.2s;
}
.ahead {
  background: var(--ahead);
}
h2 {
  margin: 0;
  font-size: 14px;
  font-weight: 500;
}
output {
  font-size: 56px;
  line-height: 64px;
  font-variant-numeric: tabular-nums;
}
button {
  height: 36px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: var(--ground);
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.add {
  width: 100%;
  background: var(--ink);
  color: light-dark(#ffffff, #171717);
}
button:disabled {
  opacity: 0.4;
  cursor: default;
}
footer {
  display: flex;
  justify-content: center;
  gap: 8px;
  margin-top: 12px;
}
\`\`\`
## What one file is
One file is one match. Share the match and both players keep the same score, each on their own phone.
## Done looks like
- [x] Two players, each with a big +1
- [x] Undo takes back the last point
- [ ] A match is a file, so it's there tomorrow
- [ ] Both phones show a point the moment it's scored
- [ ] An agent can read the score, and call the match
## Milestones
| Milestone | Who | When | Status |
| --- | --- | --- | --- |
| Made with Chat, and played once | Ada | Monday | Done |
| A match saved as a file | Jo | Wednesday | In progress |
| Live on two phones | Jo | Thursday | Not started |
| Published | Ada | Friday | Not started |
## Not doing
- Leagues, tables and seasons
- An account of its own: Alto already knows who is playing`,
  },
  {
    name: "Launch week",
    icon: "📅",
    about: "Five days from a draft to an app anyone can add.",
    text: `> [!TIP] **The one thing this week:** someone we've never met adds Scorekeeper to their Home.
## Days
### Monday
- [x] Add the draft to Home, and play a full match on it
- [x] Fix what got in the way
### Tuesday
- [x] Send the app to three friends, as a file
- [ ] Watch one of them open it, and say nothing
### Wednesday
- [ ] Try it on a phone, in the dark theme and with the keyboard
- [ ] Open it with nothing in it yet: does it say what to do?
### Thursday
- [ ] Check the bundle for keys, private links and test data
- [ ] Write the description: what it does, in one line
- [ ] Draw the icon
### Friday
- [ ] Choose **Publish…** on Home, and open the link signed out
- [ ] Share the link in Alto's Discord
- [ ] Read every reply
## What we'll say
> Keep score of any game with a friend. It's one file: open it, play, send it on.
## Looking back
| What we hoped | What happened |
| --- | --- |
| Friends could start without asking us |  |
| Someone we don't know added it |  |
| Someone made their own version |  |`,
  },
  {
    name: "Meeting notes",
    icon: "🗓️",
    about: "What was said and decided about an app, and who does what next.",
    text: `**Scorekeeper, Tuesday.** Ada, Jo and Sam. Everyone wrote on this page at once.
## Agenda
1. What three friends did with the first version
2. Where a match is kept
3. What goes out on Friday
## Notes
- Everyone found +1 without help. Nobody found **Undo** until they needed it.
- Two of them asked the same thing: *“Can we both have it open?”*
  - Sending the app gives each of them a score of their own.
  - Sharing a **file** gives them the same one.
- Sam's agent read these notes and drafted the description for its public page.
## Decisions
> [!NOTE] **A match is a file.** Whoever starts it owns it, and invites the other player as an editor.
- Friday's version has two players. More can wait.
## Action items
- [x] Ada: put Undo beside the score
- [ ] Jo: keep each match in a file
- [ ] Sam: try it on a phone with no signal
- [ ] Everyone: play one real game before Friday`,
  },
  {
    name: "Decision",
    icon: "⚖️",
    about: "A choice about an app, its options and why you picked one.",
    text: `> [!NOTE] **Decision:** a match is a file. **By:** Ada and Jo, before Friday's launch.
## The question
Where does Scorekeeper keep the score? Today it's only on the page, and gone when the page closes.
## Options
| Option | Good | Bad | Work |
| --- | --- | --- | --- |
| Only on the page | Nothing to build | Gone on reload, and one screen only | None |
| In this browser | Works signed out | The other player can't see it, and the browser may clear it | Small |
| In a file | Both players see it, and it's there tomorrow | Sharing it takes an account | A small backend |
| On a server of ours | We can do anything | We'd run it, pay for it and hold everyone's scores | Large |
## What we picked, and why
**In a file.** Each match gets its own small database and its own people, and Alto runs it. We write the app and never see the scores. They belong to whoever played.
## What it costs us
- Someone signed out can play, but can't invite the other player.
- We can't count how many matches people play. We're fine with that.
## Next steps
- [ ] Decide who may change the score: editors, and never viewers
- [ ] Check that in the file's backend, not only by hiding the button
- [ ] Look at this again once someone asks for three players`,
  },
  PROJECT,
  {
    name: "Components",
    icon: "🧩",
    about: "The pieces Alto apps are made of, each with its look and its code to change.",
    text: `The pieces Alto apps are made of, in the look of Alto's own kit. Press Code on any of them to change it, or add your own beside it from its menu.
${PIECES.map((p, i) => `\`\`\`html grid ${p.name}\n${p.html}\n\`\`\`\n${i % 2 ? "\n" : ""}`).join("")}`,
  },
  {
    name: "Make an Alto app",
    icon: "🪄",
    about: "A skill: teach your agent to make apps for Alto, your way.",
    skill: "Makes a small app for Alto from a one-line idea. Use it when someone asks for an app, a tool or a game to open in Alto.",
    text: `A working Alto app in a folder of its own, built as one \`.wbn\` file, and tried before it is handed over.
## Steps
1. Say back in one sentence what the app does and what **one file** of it is: a match, a trip, a list. Ask only if a wrong guess would mean starting over.
2. Read [Run your app locally](https://alto-os.com/explore/docs/local-development.md).
3. Build the one screen people use most. Use Vite and \`@alto-os/sdk/vite\`, and make \`npm run build\` write \`dist/app.wbn\`.
4. If people should come back to it or share it, keep it in a file: read [Save a shared counter](https://alto-os.com/explore/docs/live-files.md) first.
5. Run \`alto dev .\` and use the app as a person would, on a narrow screen too.
6. Say what you made, how to open it, and what you didn't do.
## Rules
- Start with one screen. Leave out settings nobody asked for.
- Real work goes in the file. The page's own storage can be cleared at any time.
- Check who may change the file in its backend, not only on the page.
- Ask for no permission the app doesn't need.
- Leave signing and publishing to the person.
## Example
> Make something to keep score when we play cards.
Scorekeeper: two names, a big +1 for each, and Undo. One file is one match, so both players can have it open.
## Before finishing
- [ ] It opens with nothing in it, and says what to do first
- [ ] It works on a phone, in the dark theme and with the keyboard
- [ ] There are no keys or private links in the code`,
  },
];

/**
 * A template's writing as blocks, with no ids yet: a line each, the lines between two fences of three backticks one
 * block of code, or a sandbox where the fence says so (clip.ts's fenceAt: a fence a file, one after another), and the
 * lines of a Markdown table one table.
 */
export function templateBlocks(template: Template): Loose[] {
  const lines = template.text.split("\n");
  const out: Loose[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = line.startsWith("```") ? fenceAt(lines, i) : undefined;
    if (fence) {
      out.push(fence.block);
      i = fence.end;
    } else if (line.startsWith("|")) {
      let end = i;
      while (lines[end + 1]?.startsWith("|")) end++;
      out.push(...fromText(lines.slice(i, end + 1).join("\n")));
      i = end;
    } else if (!line) out.push({ kind: "text", text: "" });
    else out.push(...fromText(/^(-|\d+\.|- \[[ x]\]|>)$/.test(line) ? `${line} ` : line));
  }
  return out;
}
