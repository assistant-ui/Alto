// What the Welcome board says, and where on it (welcome.ts).

/** The words over the notes: from where, in what room and how large. */
export const TITLE = { y: 0, h: 64, size: 48, text: "Try it here" };
export const ABOUT = { y: 84, h: 56, size: 20, text: "This is a real board. Change anything on it." };
/** The notes, left to right: something to do, then how. An arrow joins each to the next. */
export const NOTES = [
  { fill: "yellow-soft", text: "Move me\n\nDrag this note. The arrow follows." },
  { fill: "blue-soft", text: "Add a note\n\nPress N, or choose Sticky note below, then click an empty spot." },
  { fill: "green-soft", text: "Start your own\n\nOn Home, right-click Canvas and choose New file." },
  { fill: "pink-soft", text: "Find it again\n\nLibrary, in the sidebar, lists what you make." },
] as const;
/** The last note where the board begins in its page and is a draft from the first change on (alto-ui/begun): Alto's Home and this app both go by lib/guest.ts's switch. */
const DRAFT = "Yours to keep\n\nOnce you change this board it's a draft, deleted 24 hours after it was last open. Sign in to keep it, and to share it.";
/** The notes as they read now: `draft`, where the board becomes a draft. */
export const notes = (draft: boolean) => NOTES.map((note) => ({ ...note, text: draft && note.fill === "pink-soft" ? DRAFT : note.text }));
/** What the board said in earlier builds, for a board one of them kept in a browser. */
export const EARLIER: readonly string[] = [
  "Find it again\n\nLibrary, on Home, lists what you make.",
  "Welcome to Alto",
  "Apps here are simple screens over files you own. This board is one of those files: move things around, draw on it, or clear it and start your own.",
  "Apps\n\nHome holds your apps. Click one to open it. Right-click one, or the ground between them, for more.",
  "Files\n\nWhat you make in an app is a file, like this board. Library, on Home, lists them all.",
  "On Home\n\nIn Library, right-click a file or a folder and choose Add to Home. On Home, its menu shows it as a widget.",
  "Yours to keep\n\nSigned out, a board stays in this browser, which may clear it. Sign in and it moves to your account, to keep and to share.",
  "Files\n\nWhat you make in an app is a file, like this board. Browse, in the dock, lists them all.",
  "Files\n\nWhat you make in an app is a file, like this board. Browse, on Home, lists them all.",
  "On Home\n\nIn Browse, right-click a file or a folder and choose Add to Home. On Home, its menu shows it as a widget.",
];
export const SIDE = 220;
export const STEP = SIDE + 60;
export const ROW = 190;
export const WIDE = STEP * NOTES.length - 60;
