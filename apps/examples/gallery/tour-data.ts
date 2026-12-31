// The guides' interactive tours: each screenshot's places and extra views. Kept plain (no React or JSON imports) so
// both the browser component and the build-time doc renderer (including under Node) share one list.

export type Box = [x: number, y: number, width: number, height: number];
export type Place = { picture?: string; label: string; description: string; desktop?: Box; phone?: Box };

const home: Place[] = [
  { label: "Explore", description: "Start here: choose + beside an app to put it on Home. On a phone, open this menu first." },
  { label: "Canvas", description: "Start a blank board here. Right-click or touch and hold, then choose New file." },
  { label: "Library", description: "Find your apps and files together, including boards you took off Home. On a phone, open this menu first." },
  { label: "Ask Alto", description: "Open the assistant beside your work. It asks you to sign in first, and the default Chat app needs an AI provider key." },
];

const library: Place[] = [
  { label: "Your board", description: "The .canvas ending tells you which app opens Saturday route. To see where it’s saved, check its location." },
  { label: "The app", description: "Canvas is the tool. Use the same app to open Saturday route or start another board." },
  { label: "This device", description: "Older boards made signed out are here. Files here stay in this browser, even after you sign out." },
  { label: "Alto cloud", description: "Look inside for Saturday route. Made signed out, it’s a draft, deleted 24 hours after it was last open. Sign in to keep it, and check for it here before switching devices." },
  { label: "Check a file", picture: "location", description: "Right-click a file or touch and hold it. Choose Get info. The line under the name ends in “Alto cloud.” Type says Draft for a board made signed out, which only the original browser can open." },
];

const route: Place[] = [
  { label: "New file", picture: "new-file", description: "Right-click Canvas on Home or touch and hold on a phone. Choose New file for a blank board." },
  { label: "Rename", picture: "rename", description: "In the sidebar, open … beside the board. Choose Rename and enter Saturday route. Signed out, do it before the first note." },
  { label: "Sticky note", description: "Choose Sticky note or press N, then tap the board where you want a note." },
  { label: "Arrow", description: "Choose Arrow or press A, then drag from inside Station to inside Lake." },
  { label: "Select", description: "Choose Select or press V, then drag Lake. Look for the arrow to move with it." },
  { label: "Reopen", picture: "library", description: "In Library, double-click Saturday route.canvas under Files, or tap it on a phone. Check for both stops." },
  { label: "Share", description: "To invite someone, choose Share and enter their handle. Signed out, sign in there first." },
];

const chat: Place[] = [
  { label: "Files", description: "Attach sends the file’s contents. Linking a file sends its name and address. Linking a chat can include its messages.", desktop: [9, 58, 260, 69], phone: [25, 58, 260, 69] },
  { label: "Model", description: "Choose a model before you send. For a short question, look for one that costs less.", desktop: [16, 175, 103, 38], phone: [32, 175, 103, 38] },
  { label: "Dictate", description: "Use the microphone to fill the message box. Review the words before choosing Send.", desktop: [460, 130, 40, 40], phone: [294, 130, 40, 40] },
];

const desk: Place[] = [
  { label: "Your site", description: "The page in main.jsx sets the counter’s theme. The site chooses which app to load and which services it can use.", desktop: [18, 11, 138, 80], phone: [9, 11, 138, 80] },
  { label: "Embedded app", description: "The button and number live inside hello.wbn. The site can change the theme without restarting the app or reading the count.", desktop: [23, 102, 578, 202], phone: [15, 102, 360, 202] },
];

const walk: Place[] = [
  { label: "On Home", description: "Open Saturday walk here to go straight to your three files in Library." },
  { label: "Folder", picture: "walk-folder", description: "Right-click the folder or touch and hold it. Add to Home puts it on your desktop. Pin puts it in the sidebar." },
  { label: "Files", picture: "walk-files", description: "Open the menu of Packing list.pages to share just that file. The route and timetable keep their own sharing settings." },
  { label: "Editor", picture: "walk-invite", description: "Choose Editor so your friend can tick things off. Check the folder names under their handle before you invite them." },
  { label: "Link access", picture: "walk-invite", description: "Only people added keeps others from joining through a link. Check People to see who’s already on the list." },
];

const skill: Place[] = [
  { label: "Name", description: "The title Walk brief gives the skill its name, walk-brief. Check the name here after a rename.", desktop: [120, 268, 148, 31], phone: [15, 247, 150, 31] },
  { label: "When to use", description: "Tell an assistant when to use these instructions. This line becomes the description in SKILL.md.", desktop: [120, 300, 303, 30], phone: [15, 277, 300, 31] },
  { label: "Page menu", description: "Open the title at the top left. On a narrow screen you might see only the first few letters.", desktop: [44, 48, 135, 36], phone: [45, 48, 105, 36] },
  { label: "Download", picture: "skill-save", description: "Choose Download, then Skill to save SKILL.md. Copy as Markdown puts the same instructions on your clipboard.", desktop: [270, 310, 186, 34], phone: [70, 311, 191, 33] },
  { label: "Ask in Pages", description: "Owners and editors can ask the eyes at the bottom right to change this page. On a phone, the face beside + at the top opens Alto’s main assistant.", desktop: [912, 551, 48, 47], phone: [334, 504, 44, 44] },
];

export const tours = {
  skill: { places: skill, label: "Find the instructions and export a skill", start: 0 },
  walk: { places: walk, label: "Find the folder and share a file", start: 0 },
  desk: { places: desk, label: "Explore the counter screenshot", start: 0 },
  chat: { places: chat, label: "Find in Chat", start: 0 },
  home: { places: home, label: "Find on Home", start: 0 },
  library: { places: library, label: "Find in Library", start: 0 },
  route: { places: route, label: "Find a step", start: 2 },
};

export type TourName = keyof typeof tours;

/** The tour a screenshot filename (`home.png`) opens, if any. */
export function tourName(screenFile: string): TourName | undefined {
  if (!screenFile.endsWith(".png")) return undefined;
  const stem = screenFile.slice(0, -4);
  return Object.hasOwn(tours, stem) ? (stem as TourName) : undefined;
}

/** All screenshot view names a tour displays: its main screenshot first, then each distinct extra `picture`. */
export function tourViews(tour: TourName): string[] {
  return [...new Set([tour, ...tours[tour].places.flatMap((p) => (p.picture ? [p.picture] : []))])];
}
