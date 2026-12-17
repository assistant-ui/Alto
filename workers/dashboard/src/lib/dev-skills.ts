import design from "./skills/design.md?raw";

// The Developer assistant's skills (dev-assistant.ts): how to do one kind of work well, written down once. The
// assistant is told each skill's name and when it applies, and reads the rest with its `skill` tool when that work
// comes up, so what it isn't using stays out of the conversation. A new skill is a new entry here.

export interface Skill {
  /** What the assistant calls it. */
  name: string;
  /** What a person reads it as (Developer's Connectors page). */
  title: string;
  /** When it applies, in a line: the assistant always has this. */
  description: string;
  /** How to do the work: read on demand. */
  body: string;
}

// The two examples are published apps' own icons (apps/slides and apps/calendar, public/icon.svg).
const APP_ICON: Skill = {
  name: "app-icon",
  title: "App icon",
  description: "Draw a dev app's icon, /favicon.svg, in the style of appOS's published apps. Use it for every app you create, unless the person gave an icon or asked for none, and whenever they ask for a new icon.",
  body: `An app's icon is the SVG file /favicon.svg at its root. Write it with write_file right after create_dev_app, before the app's other files, so the app has its icon while the rest is written.

The icon is a picture of the one thing the app is for (a slide on a stand for a presentations app, a calendar page for a calendar), built from two to four large, soft shapes laid over each other. It is not a letter, not a logo on a coloured square, and not a line drawing.

Rules:
- The root is <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">. No width or height.
- No background and no tile: the shapes are the icon, on nothing. The shell draws no square behind it.
- Fill the canvas: the picture reaches to about 20 from each edge, and its weight sits in the middle.
- Shapes are rounded rectangles (rx 18 to 35, or half the short side for a pill), circles, and paths with rounded corners. No sharp corners, no thin parts: nothing narrower than 20.
- Every large shape is filled with a linearGradient in <defs>, from a lighter tint at the top left (x1="0" y1="0") to a deeper tone at the bottom right (x2="1" y2="1"), in two or three stops. Give each gradient its own id.
- One colour family, or two neighbours on the colour wheel (blue with violet, orange with red, green with teal). Saturated and bright, never grey, brown or black. Pick the family that suits what the app is for, and vary it from app to app.
- Layer the shapes back to front. A shape lying over another can have opacity 0.86 to 0.98, so the one under it shows through a little.
- An optional mark on top, in #FFFFFF: one simple solid shape, or a stroke 14 to 23 wide with round caps and joins. At most one.
- No text, no outlines around shapes, no filters, shadows, masks, images, scripts, styles or links to anything outside the file.
- Small: under 2000 characters. It has to read at 20 pixels, so leave out detail that would not show.

Two published icons, to match in kind. A presentations app:

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="g0" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#D3452C"/><stop offset="1" stop-color="#FA712E"/></linearGradient><linearGradient id="g1" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFAC6F"/><stop offset="0.5" stop-color="#FF8153"/><stop offset="1" stop-color="#F45764"/></linearGradient></defs><g fill="url(#g0)"><rect x="115" y="165" width="26" height="56" rx="8"/><rect x="77" y="207" width="102" height="22" rx="11"/></g><rect x="17" y="34" width="222" height="150" rx="30" fill="url(#g1)"/><path d="M103 80C103 70 111 66 120 71L161 99Q174 109 161 119L120 147C111 152 103 148 103 138Z" fill="#FFFFFF" opacity="0.98"/></svg>

A calendar:

<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs><linearGradient id="g0" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF9382"/><stop offset="0.5" stop-color="#FF595C"/><stop offset="1" stop-color="#E93753"/></linearGradient><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF684A"/><stop offset="1" stop-color="#D42348"/></linearGradient><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFB79C"/><stop offset="1" stop-color="#FF735F"/></linearGradient></defs><rect x="27" y="39" width="202" height="187" rx="35" fill="url(#g0)"/><path d="M27 93V74Q27 39 62 39H194Q229 39 229 74V93Z" fill="url(#g1)" opacity="0.86"/><g fill="url(#g2)"><rect x="70" y="21" width="24" height="54" rx="12"/><rect x="162" y="21" width="24" height="54" rx="12"/></g><path d="M91 124H165L119 196" fill="none" stroke="#FFFFFF" stroke-width="23" stroke-linejoin="round" stroke-linecap="round"/></svg>

Don't copy these: draw the app's own subject, in its own colours. Don't describe the icon in your answer beyond saying the app has one.`,
};

/**
 * A skill kept as a page (skills/*.md): its name and description from the page's front matter, its title from the
 * page's heading, the rest its body.
 */
function page(source: string): Skill {
  const [, front = "", rest = source] = /^---\n([\s\S]*?)\n---\n+([\s\S]*)$/.exec(source) ?? [];
  const field = (key: string) => new RegExp(`^${key}:\\s*"?(.*?)"?\\s*$`, "m").exec(front)?.[1] ?? "";
  const [, title = field("name"), body = rest] = /^# (.*)\n+([\s\S]*)$/.exec(rest) ?? [];
  return { name: field("name"), title, description: field("description"), body };
}

/** How an app looks: the Base design system. */
const DESIGN = page(design);

export const SKILLS: readonly Skill[] = [DESIGN, APP_ICON];
