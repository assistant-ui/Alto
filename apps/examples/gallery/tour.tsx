// The tours over the guides' pictures. A picture's size and where each place is on it, in pixels, wide and on a phone, are in
// tour-boxes.json, which scripts/guide-shots.ts writes as it takes them; for a picture taken by hand they are here.
import { useState } from "react";
import measured from "./tour-boxes.json";

type Box = [x: number, y: number, width: number, height: number];
type Place = { picture?: string; label: string; description: string; desktop?: Box; phone?: Box };
/** [width, height, phone height]. All phone captures are 390 pixels wide. */
type Size = [width: number, height: number, phone: number];
const taken = measured as unknown as Record<string, { size: Size; places: Record<string, Record<"desktop" | "phone", Box>> } | undefined>;
const home: Place[] = [
  { label: "Explore", description: "Start here: choose + beside an app to put it on Home. On a phone, open this menu first." },
  { label: "Canvas", description: "Start a blank board here. Right-click or touch and hold, then choose New file." },
  { label: "Library", description: "Find your apps and files together, including boards you took off Home. On a phone, open this menu first." },
  { label: "Ask Alto", description: "Open the assistant beside your work. It asks you to sign in first, and the default Chat app needs an AI provider key." },
];
const library: Place[] = [
  { label: "Your board", description: "The .canvas ending tells you which app opens Saturday route. To see where it’s saved, check its location." },
  { label: "The app", description: "Canvas is the tool. Use the same app to open Saturday route or start another board." },
  { label: "This device", description: "Look inside for Saturday route. Files here stay in this browser, even after you sign out." },
  { label: "Alto cloud", description: "Open this location after signing in. Check for your board inside it before switching devices." },
  { label: "Check a file", picture: "location", description: "Right-click a file or touch and hold it. Choose Get info. The line under the name ends in “This device.” You can only open this board in the original browser." },
];

const route: Place[] = [
  { label: "New file", picture: "new-file", description: "Right-click Canvas on Home or touch and hold on a phone. Choose New file for a blank board." },
  { label: "Sticky note", description: "Choose Sticky note or press N, then tap the board where you want a note." },
  { label: "Arrow", description: "Choose Arrow or press A, then drag from inside Station to inside Lake." },
  { label: "Select", description: "Choose Select or press V, then drag Lake. Look for the arrow to move with it." },
  { label: "Rename", picture: "rename", description: "In the sidebar, open … beside the board. Choose Rename and enter Saturday route." },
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

function boxOf(tour: string, { label, picture = tour, ...by }: Place, view: "desktop" | "phone"): Box {
  const box = by[view] ?? taken[picture]?.places[label]?.[view];
  if (!box) throw new Error(`No box for ${label} on ${picture}`);
  return box;
}

const tours = {
  skill: { places: skill, label: "Find the instructions and export a skill", start: 0 },
  walk: { places: walk, label: "Find the folder and share a file", start: 0 },
  desk: { places: desk, label: "Explore the counter screenshot", start: 0 },
  chat: { places: chat, label: "Find in Chat", start: 0 },
  home: { places: home, label: "Find on Home", start: 0 },
  library: { places: library, label: "Find in Library", start: 0 },
  route: { places: route, label: "Find a step", start: 1 },
};

// The picture is a second way to select the same places as the labeled buttons below it.
function Highlight({ tour, size, places, index, select, mobile }: {
  tour: string; size: string; places: Place[]; index: number; select: (i: number) => void; mobile?: boolean;
}) {
  const view = mobile ? "phone" : "desktop";
  const [x, y, width, height] = boxOf(tour, places[index], view);
  return (
    <svg aria-hidden className={mobile ? "tour-mobile" : "tour-desktop"} viewBox={`0 0 ${size}`} fill="none">
      {places.map((place, i) => {
        if (place.picture !== places[index].picture) return null;
        const [left, top, w, h] = boxOf(tour, place, view);
        return (
          <rect key={place.label} className="tour-target" x={left} y={top} width={w} height={h} rx="10" onClick={() => select(i)}>
            <title>{place.label}</title>
          </rect>
        );
      })}
      <rect x={x} y={y} width={width} height={height} rx="10" stroke="white" strokeWidth="5" vectorEffect="non-scaling-stroke" />
      <rect x={x} y={y} width={width} height={height} rx="10" stroke="#155cdb" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** The sizes of the pictures taken by hand. */
const sizes: Record<string, Size> = { skill: [970, 608, 560], "skill-save": [970, 608, 560], desk: [624, 324, 324], chat: [540, 273, 273] };

export function Tour({ screen }: { screen: HTMLImageElement }) {
  const tour = screen.dataset.tour as keyof typeof tours;
  const { places, label, start } = tours[tour];
  const [index, setIndex] = useState(start);
  const current = places[index];
  const view = current.picture ?? tour;
  const [width, height, mobileHeight] = taken[view]?.size ?? sizes[view];
  return (
    <figure className="doc-tour" data-guide={tour}>
      <div className="tour-view">
        <picture>
          <source media="(max-width: 600px)" srcSet={screen.getAttribute(`data-${view}-phone`)!} width={390} height={mobileHeight} />
          <img src={screen.getAttribute(`data-${view}`)!} width={width} height={height} alt={current.picture ? current.label + " in Alto" : screen.alt} loading="lazy" />
        </picture>
        <Highlight tour={tour} size={`${width} ${height}`} places={places} index={index} select={setIndex} />
        <Highlight tour={tour} size={`390 ${mobileHeight}`} places={places} index={index} select={setIndex} mobile />
      </div>
      <figcaption>
        <div role="group" aria-label={label}>
          {places.map(({ label }, i) => (
            <button key={label} type="button" aria-pressed={index === i} onClick={() => setIndex(i)}>{label}</button>
          ))}
        </div>
        <div className="tour-tip" aria-live="polite">{current.description}</div>
      </figcaption>
    </figure>
  );
}
