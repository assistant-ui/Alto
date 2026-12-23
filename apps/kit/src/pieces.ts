// What is in the kit: every piece, by the page it is on. The page shows them all, a file of the app shows one
// (backend/index.ts), and both name one by its example's file.
/** A stage of its own size: for what fills a page, what floats at its top, and a whole layout. */
export type Stage = "page" | "bar" | "layout";
/** In the page's order: the example's file, its name, when to use it, and a stage of its own size for what fills a page. */
export type Pieces = [file: string, name: string, about: string, stage?: Stage][];
export const COMPONENTS: Pieces = [
  ["buttons", "Buttons", "A solid button for the one main thing in a dialog or an empty page. Muted or outlined for the rest. Dark red on light red for what can't be undone."],
  ["icon-buttons", "Icon buttons", "For what an icon everybody knows can say. The label is its tooltip. Blue when it's on, or has something new. Gray while what it opened shows. The filled ones are for a message: speak, send and stop."],
  ["bar", "Bar", "Pills that float over the page. On the left, what this is and what you add. On the right, the view and Share.", "bar"],
  ["menu", "Menu", "To choose from a list, and for what is used less."],
  ["popover", "Popover", "For anything else a button shows."],
  ["choices", "Choices", "Segments for two to four, a field with a menu for more, a switch for one thing that is on or off."],
  ["fields", "Fields", "Text, a number, longer text. They save as you type, and keep your words when somebody else changes the file."],
  ["card", "Card", "Things in a list, on the page."],
  ["panel", "Panel", "Options for what is selected, beside it. On a phone it's a sheet.", "page"],
  ["dialog", "Dialog", "A few things to fill in, over the page. For more than that, make a page."],
  ["sidebar", "Sidebar", "The app's name, its pages, then sections that fold and scroll. Buttons show under the pointer. Put it on the left of Panels."],
  ["panels", "Panels", "An app's layout: up to three panels around the main part. Drag an edge, or press ⌘B, ⌘I or ⌘J. On a phone the sides are sheets.", "layout"],
  ["tab-strip", "Tab strip", "What is open in a side panel, across its top. The plus opens another. Put it in a header of Panels."],
  ["confirm", "Confirm", "Before something is gone for good, or for everyone. The button says what it does."],
  ["code", "Code", "In color, light and dark, with a copy button. It knows 25 languages and loads each when it's needed."],
  ["trace", "Trace", "What an assistant did on the way to its answer: thinking, tools and sources, a line each. Press one to open it."],
  ["trace-waterfall", "Trace waterfall", "How long each step of a run took, on one line of time. Press a step for its details."],
  ["scroll-fade", "Scroll fade", "What scrolls fades at an edge while there's more past it."],
  ["notice", "Notice", "Something to know, in the page beside what it's about, for as long as it's true. What soon goes is a message."],
  ["toasts", "Messages", "What went wrong or is going on, at the top of the page. Offline shows by itself."],
  ["empty", "Empty page", "One line on what goes here, and the button that adds it.", "bar"],
];
export const MOTION: Pieces = [
  ["learn-more", "Learn more", "A link onward, after a line that says what is there. On hover its chevron becomes an arrow."],
  ["like-button", "Like button", "A heart that fills with a pop and a burst. Only for a press, not when somebody else likes it."],
  ["number-pop", "Number pop", "Only the digits that changed come in: from below as it grows, from above as it shrinks."],
  ["icon-swap", "Icon swap", "Two icons trade places in one slot, as copy and copied do."],
  ["theme-toggle", "Theme toggle", "An icon swap that makes the app light or dark. Until it is pressed, an app follows the system."],
  ["text-swap", "Text swap", "A label that changes in place. Its width follows."],
  ["shimmer-text", "Shimmer text", "Something is on its way and takes longer than a moment, such as an assistant that is thinking."],
  ["streaming-text", "Streaming text", "An assistant's words as they arrive. The newest two are blue, then settle."],
  ["skeleton-reveal", "Skeleton reveal", "A placeholder in the shape of what comes, which fades into it with no jump."],
  ["text-reveal", "Text reveal", "Lines rise in one after another, or words with by=\"word\". Once, for a page's first words."],
  ["gooey-plus", "Gooey plus", "A plus that splits into two to four things to add."],
  ["error-shake", "Error shake", "A field that shakes when what was typed can't be taken, with why under it."],
  ["card-stack", "Card stack", "A pile that fans out, for two to five cards. Point at it."],
  ["orb", "Orb", "A moving orb of color for an assistant, or for somebody without a picture. The same name is always the same orb."],
  ["bg", "Wallpaper", "Color that flows slowly behind a page, as a phone's moving wallpaper, or holds still. A light look and a dark one, some of them close to grey. Pick one, or type a name of your own.", "layout"],
  ["avatar-group", "Avatar group", "Who is here. The one you point at lifts and says their name."],
];

export const DATA: Pieces = [
  ["column-chart", "Columns", "How much, over a few days or groups. Point at one for its number."],
  ["line-chart", "Lines", "How something changes over time. Two or more say which is which."],
  ["bar-chart", "Bars", "Which is the biggest, when the names are long."],
  ["pie-chart", "Ring", "Parts of a whole, for two to five of them. For more, use bars."],
  ["small-charts", "Small charts", "Beside a number, in a card or a row. No axes and no tooltip."],
  ["activity-graph", "Activity graph", "How much happened on each day, over weeks: a square a day, darker for more. Point at one for its number."],
];

/** Every piece, for a file to find its own. */
export const PIECES: Pieces = [...COMPONENTS, ...MOTION, ...DATA];
