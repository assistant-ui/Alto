// The marks of Alto's apps, for where many of them are side by side: a list, a table, tabs. Each says what its app is for in
// a few flat shapes: a pale body, sometimes a soft second shape, and one slim detail in the app's color. The color itself is
// never most of a mark, so a row of them stays light. Each is an export of its own, so an app ships only the ones it uses, and
// each goes wherever the kit takes an icon. An app's own icon, on Home and its tab, is its public/icon.svg.
import type { LogoMark } from "./icons";

/** On a grid of 24, from one color: the pale body, the detail in a little more than the color itself, and what is `soft` between the two. */
/* @__NO_SIDE_EFFECTS__ */ const app = (color: string, pale: string, detail: string, soft = ""): LogoMark => {
  const layer = (fill: string, shapes: string) =>
    shapes && `<g fill='${fill}' stroke-linecap='round' stroke-linejoin='round'>${shapes.replaceAll("<l ", `<path fill='none' stroke-width='1.5' stroke='${fill}' `)}</g>`;
  const tint = (share: number, to = "#fff") => `color-mix(in oklab, ${color} ${share}%, ${to})`;
  return { w: 24, h: 24, body: layer(tint(30), pale) + layer(tint(60), soft) + layer(tint(90, "#000"), detail) };
};

const BUBBLE = "<path d='M7 2.5H17A5 5 0 0 1 22 7.5V13.5A5 5 0 0 1 17 18.5H12.5L8 21.8A.9.9 0 0 1 6.6 21.1V18.5A5 5 0 0 1 2 13.5V7.5A5 5 0 0 1 7 2.5Z'/>";

/** Shapes on a board. */
export const CanvasMark = app("#3b82ff", "<rect x='2' y='2.5' width='14.5' height='14.5' rx='4.5' transform='rotate(-8 9.25 9.75)'/>", "<circle cx='16.4' cy='16.4' r='4.6'/>");
/** An open book. */
export const PagesMark = app("#ff7f24", "<path d='M11.6 6.2C9.2 4.2 6.4 3.5 3.8 3.5A1.8 1.8 0 0 0 2 5.3V17A1.8 1.8 0 0 0 3.7 18.8C6.6 19 9.2 19.6 11.6 21.2Z'/>", "<l d='M5 8.3Q7 8.5 8.6 9.3M5 12Q7 12.2 8.6 13'/>", "<path d='M12.4 6.2C14.8 4.2 17.6 3.5 20.2 3.5A1.8 1.8 0 0 1 22 5.3V17A1.8 1.8 0 0 1 20.3 18.8C17.4 19 14.8 19.6 12.4 21.2Z'/>");
/** Hills under a sun. */
export const ImagesMark = app("#f5457a", "<rect x='2' y='3' width='20' height='18' rx='5'/>", "<circle cx='15.8' cy='8.2' r='1.8'/><path d='M2 16.2L6.7 11.7A2 2 0 0 1 9.5 11.7L12.7 14.9L14.3 13.5A2 2 0 0 1 17 13.5L22 18A5 5 0 0 1 17 21H7A5 5 0 0 1 2 16.2Z'/>");
/** A screen on its stand. */
export const SlidesMark = app("#f76442", "<rect x='2' y='3' width='20' height='14' rx='4.5'/>", "<path d='M10.3 7.9A.75.75 0 0 1 11.5 7.3L14.4 9.4A.75.75 0 0 1 14.4 10.6L11.5 12.7A.75.75 0 0 1 10.3 12.1Z'/><l d='M12 17V20.7M8.5 20.7H15.5'/>");
/** A pointer on a frame. */
export const DesignMark = app("#8455f7", "<rect x='2' y='2' width='17' height='17' rx='5'/>", "<path d='M11 12.2A.95.95 0 0 1 12.2 11L20.5 14A.9.9 0 0 1 20.5 15.7L17.3 17.1L15.9 20.3A.9.9 0 0 1 14.2 20.3Z'/>");
/** An artboard, and the corners it is sized by. */
export const FrameMark = app("#4285f4", "<rect x='5.5' y='5.5' width='13' height='13'/>", "<circle cx='5.5' cy='5.5' r='1.5'/><circle cx='18.5' cy='5.5' r='1.5'/><circle cx='5.5' cy='18.5' r='1.5'/><circle cx='18.5' cy='18.5' r='1.5'/>", "<l d='M5.5 2.5V21.5M18.5 2.5V21.5M2.5 5.5H21.5M2.5 18.5H21.5'/>");
/** A pencil and its line. */
export const DrawMark = app("#2b9af3", "<rect x='2' y='4' width='18' height='18' rx='5'/>", "<path d='M-1.5-7.6A1.5 1.5 0 0 1 1.5-7.6V3.4L.45 6.4A.48.48 0 0 1-.45 6.4L-1.5 3.4Z' transform='translate(15.6 7.8) rotate(45)'/>", "<l d='M5.5 16.5C7 14.5 8.6 15 8.5 16.4S9.5 18.6 11 17.5S14 16.6 15.8 17.8'/>");
/** One note over another, its corner cut off. */
export const StickiesMark = app("#f5a300", "<rect x='2.5' y='2.5' width='15' height='15' rx='4' transform='rotate(-8 10 10)'/>", "<l d='M10.3 11.5H17.7M10.3 15H13.5'/>", "<path d='M10.5 7H18A4 4 0 0 1 22 11V16L16 22H10.5A4 4 0 0 1 6.5 18V11A4 4 0 0 1 10.5 7Z'/>");
/** A heading's sign on a page. */
export const MarkdownMark = app("#5584bd", "<rect x='3.5' y='2' width='17' height='20' rx='5'/>", "<l d='M10.7 8L9.5 16M14.5 8L13.3 16M8.3 10.4H16.3M7.7 13.6H15.7'/>");
/** What sits on a line. */
export const BaselineMark = app("#1fb583", "<rect x='4' y='3.5' width='8' height='13' rx='2.8'/>", "<l d='M2.8 20H21.2'/>", "<circle cx='16.7' cy='13' r='3.5'/>");
/** A flash. */
export const ShortcutsMark = app("#f04fa8", "<circle cx='12' cy='12' r='10'/>", "<path transform='translate(2.4 2.4) scale(.8)' d='M13.7 4.9L7.2 12.2A.9.9 0 0 0 7.9 13.7H11L10.1 18.5A.55.55 0 0 0 11 19L17 11.9A.9.9 0 0 0 16.3 10.4H13.5L14.6 5.4A.55.55 0 0 0 13.7 4.9Z'/>");
/** What is said, and its sound. */
export const RiffMark = app("#9857f5", BUBBLE, "<l d='M7.2 9.6V11.4M10.4 7.3V13.7M13.6 8.6V12.4M16.8 9.8V11.2'/>");
/** A thought, on its way out. */
export const BraindumpMark = app("#379fee", "<path d='M7.6 17A5.3 5.3 0 0 1 5.9 6.7A6.3 6.3 0 0 1 17.6 5.9A5.6 5.6 0 0 1 16.6 17Z'/>", "<l d='M8.5 9.6H15.5M8.5 12.8H12.5'/>", "<circle cx='8' cy='19.4' r='1.7'/><circle cx='4.4' cy='21.3' r='1'/>");
/** An envelope. */
export const MailMark = app("#3389f5", "<rect x='2' y='4' width='20' height='16' rx='4.8'/>", "<l d='M6 9L10.6 12.2A2.5 2.5 0 0 0 13.4 12.2L18 9'/>");
/** Two people. */
export const CommunityMark = app("#2bb35d", "<circle cx='16.3' cy='7.6' r='3.3'/><path d='M16.3 12.8C19.6 12.8 22 15 22 17.6A2.2 2.2 0 0 1 19.8 19.8H12V14A7 7 0 0 1 16.3 12.8Z'/>", "<circle cx='8.5' cy='9' r='3.1'/>", "<path d='M8.5 14.3C12.3 14.3 15 16.6 15 19.3A2.2 2.2 0 0 1 12.8 21.5H4.2A2.2 2.2 0 0 1 2 19.3C2 16.6 4.7 14.3 8.5 14.3Z'/>");
/** Columns of cards. */
export const BoardMark = app("#6474f0", "<rect x='2' y='2.5' width='20' height='19' rx='5'/>", "<rect x='6' y='6.5' width='2.6' height='11' rx='1.1'/><rect x='10.7' y='6.5' width='2.6' height='5.5' rx='1.1'/><rect x='15.4' y='6.5' width='2.6' height='8' rx='1.1'/>");
/** What was picked, in a basket. */
export const HarvestMark = app("#ec7a42", "<path d='M3.3 10.5H20.7A1.3 1.3 0 0 1 22 12.1L20.3 18.4A3.6 3.6 0 0 1 16.8 21H7.2A3.6 3.6 0 0 1 3.7 18.4L2 12.1A1.3 1.3 0 0 1 3.3 10.5Z'/>", "<l d='M8.8 13.8L9.2 17.5M15.2 13.8L14.8 17.5M12 13.8V17.5'/>", "<path d='M4.6 9.5A3.4 3.4 0 0 1 8.4 5.1A3.8 3.8 0 0 1 15.6 5.1A3.4 3.4 0 0 1 19.4 9.5Z'/>");
/** A month, and a day in it. */
export const CalendarMark = app("#f45b5b", "<rect x='2.5' y='3.5' width='19' height='18' rx='5'/>", "<l d='M7.8 2.5V5.3M16.2 2.5V5.3'/><rect x='13.7' y='13.5' width='3.8' height='3.8' rx='1.2'/>", "<path d='M7.5 3.5H16.5A5 5 0 0 1 21.5 8.5V9H2.5V8.5A5 5 0 0 1 7.5 3.5Z'/>");
/** Papers in a drawer. */
export const FilesMark = app("#4189f0", "<path d='M6 10H18A4 4 0 0 1 22 14V17.5A4 4 0 0 1 18 21.5H6A4 4 0 0 1 2 17.5V14A4 4 0 0 1 6 10Z'/>", "<l d='M9.7 15.7H14.3'/>", "<path d='M8.5 2.5H15.5A3.5 3.5 0 0 1 19 6V9H5V6A3.5 3.5 0 0 1 8.5 2.5Z'/>");
/** Books on a shelf. */
export const LibraryMark = app("#1cada4", "<rect x='2' y='3' width='5.6' height='18' rx='1.9'/><rect x='16' y='4' width='5' height='17' rx='1.9' transform='rotate(-11 18.5 12.5)'/>", "<l d='M4.8 6.8V9.3M11.2 6.8V9.3M17.4 7.7L17.9 10.1'/>", "<rect x='8.4' y='3' width='5.6' height='18' rx='1.9'/>");
/** An eye. */
export const PreviewMark = app("#4a88dc", "<path d='M12 4.3C16.8 4.3 20.2 7.4 21.7 10.7A3.1 3.1 0 0 1 21.7 13.3C20.2 16.6 16.8 19.7 12 19.7S3.8 16.6 2.3 13.3A3.1 3.1 0 0 1 2.3 10.7C3.8 7.4 7.2 4.3 12 4.3Z'/>", "<circle cx='12' cy='12' r='2.2'/>", "<circle cx='12' cy='12' r='4.7'/>");
/** A cross and a ring. */
export const TictactoeMark = app("#f58114", "<rect x='2' y='2' width='20' height='20' rx='5.5'/>", "<l d='M6.7 6.7L10.5 10.5M10.5 6.7L6.7 10.5M17.8 15.4A2.4 2.4 0 1 1 13 15.4A2.4 2.4 0 1 1 17.8 15.4'/>");
/** A tray, and what comes in. */
export const InboxMark = app("#4d78f0", "<rect x='2' y='2.5' width='20' height='19' rx='5'/>", "<l d='M12 5.8V10.8M9.8 8.8L12 11L14.2 8.8'/>", "<path d='M2 13.5H7.3C8 13.5 8.4 14 8.8 14.6C9.4 15.7 10.6 16.4 12 16.4S14.6 15.7 15.2 14.6C15.6 14 16 13.5 16.7 13.5H22V16.5A5 5 0 0 1 17 21.5H7A5 5 0 0 1 2 16.5Z'/>");
/** A vase somebody made. */
export const ArtifactsMark = app("#e2733f", "<path d='M9 2H15A1.2 1.2 0 0 1 15.5 4.3C14.8 4.7 14.7 5.5 15.1 6.2C16.2 8 18 9.6 18 13C18 16.3 16 18.5 14.8 20.5A3 3 0 0 1 12.2 22H11.8A3 3 0 0 1 9.2 20.5C8 18.5 6 16.3 6 13C6 9.6 7.8 8 8.9 6.2C9.3 5.5 9.2 4.7 8.5 4.3A1.2 1.2 0 0 1 9 2Z'/>", "<l d='M8.8 12.3L10.9 13.8L13.1 12.3L15.2 13.8'/>", "<l d='M7.7 6.3C4.3 6.4 3.5 9.8 5.2 11.7M16.3 6.3C19.7 6.4 20.5 9.8 18.8 11.7'/>");
/** Alto's two eyes, answering. */
export const ChatMark = app("#6f83ab", "<path d='M10.5 2A8.3 8.3 0 1 1 6.9 17.8L3.4 18.8A.9.9 0 0 1 2.3 17.7L3.3 14.5A8.3 8.3 0 0 1 10.5 2Z'/>", "<circle cx='7.9' cy='10.3' r='1.3'/><circle cx='13.1' cy='10.3' r='1.3'/>", "<path d='M19.9 9.6A6 6 0 0 1 20.8 18L21.5 20.6A.8.8 0 0 1 20.5 21.6L17.7 20.8A6.5 6.5 0 0 1 11.6 19.6A9.4 9.4 0 0 0 19.9 9.6Z'/>");
/** What came out of the oven. */
export const BakeoffMark = app("#eb6690", "<path d='M5 15H19L17.8 19.4A2.9 2.9 0 0 1 15 21.5H9A2.9 2.9 0 0 1 6.2 19.4Z'/>", "<l d='M8.7 9.3L9.6 10.2M12.4 6.6L12 7.8M15.6 9.2L14.9 10.4'/>", "<path d='M5.2 14A3.4 3.4 0 0 1 4.9 7.3A4 4 0 0 1 8.4 4.7A4.3 4.3 0 0 1 15.6 4.7A4 4 0 0 1 19.1 7.3A3.4 3.4 0 0 1 18.8 14Z'/>");
/** A commit in what was said. */
export const TracehubMark = app("#37a861", BUBBLE, "<l d='M5.8 10.5H9.5M14.5 10.5H18.2M14.5 10.5A2.5 2.5 0 1 1 9.5 10.5A2.5 2.5 0 1 1 14.5 10.5'/>");
/** A lake. */
export const TracelakeMark = app("#17a5c9", "<circle cx='12' cy='12' r='10'/>", "<l d='M8.5 16.7Q10.25 15.4 12 16.7T15.5 16.7'/>", "<path d='M2.02 12.6C4.7 10.3 6.7 10.3 8.7 12S13.3 13.7 15.3 12S19.3 10.3 21.98 12.6A10 10 0 0 1 2.02 12.6Z'/>");
/** Branches. */
export const ForgeMark = app("#f26a35", "<circle cx='6.5' cy='5.8' r='3.9'/><circle cx='6.5' cy='18.2' r='3.9'/><circle cx='17.5' cy='7.3' r='3.9'/>", "<circle cx='6.5' cy='5.8' r='1.6'/><circle cx='6.5' cy='18.2' r='1.6'/><circle cx='17.5' cy='7.3' r='1.6'/>", "<l d='M6.5 5.8V18.2M6.5 15C6.5 10.8 17.5 13.5 17.5 7.3'/>");
/** A mint leaf. */
export const MintMark = app("#1fb877", "<path d='M20.7 2.3C10.5 2 3.5 5.5 3.5 12.5C3.5 14.6 4.2 16.3 5.5 17.6L21.4 2.6A1.2 1.2 0 0 0 20.7 2.3Z'/>", "<l d='M3 20.8L14.3 9.4'/>", "<path d='M21.4 2.6A1.2 1.2 0 0 1 21.8 3.5C22 13.5 18.5 20 11.5 20C8.9 20 6.9 19.1 5.5 17.6Z'/>");
/** Brackets. */
export const CodeMark = app("#1f8ae6", "<rect x='2' y='3' width='20' height='18' rx='5'/>", "<l d='M8.4 9L5.6 12L8.4 15M15.6 9L18.4 12L15.6 15M13 8.4L11 15.6'/>");
/** Every example, and the one that is open. */
export const ExamplesMark = app("#8e63ea", "<rect x='2.5' y='2.5' width='8.7' height='8.7' rx='2.8'/><rect x='12.8' y='12.8' width='8.7' height='8.7' rx='2.8'/><rect x='2.5' y='12.8' width='8.7' height='8.7' rx='2.8'/>", "<circle cx='17.15' cy='6.85' r='3.5'/>");
/** A boat. */
export const ShiplogMark = app("#3687dc", "<path d='M13.2 3.6A.7.7 0 0 1 14.4 3.2L20 11.7A1 1 0 0 1 19.2 13.2H13.2Z'/><path d='M10.8 6.2V13.2H5.9A.9.9 0 0 1 5.2 11.8L9.6 5.8A.67.67 0 0 1 10.8 6.2Z'/>", "<l d='M12 2.8V14.8'/>", "<path d='M3.2 15H20.8A1.2 1.2 0 0 1 21.9 16.7L20.5 19.4A4 4 0 0 1 17 21.5H7A4 4 0 0 1 3.5 19.4L2.1 16.7A1.2 1.2 0 0 1 3.2 15Z'/>");
/** A gate, open to all of them. */
export const AigatewayMark = app("#715bf0", "<path d='M12 2A9.5 9.5 0 0 1 21.5 11.5V19.7A1.8 1.8 0 0 1 19.7 21.5H4.3A1.8 1.8 0 0 1 2.5 19.7V11.5A9.5 9.5 0 0 1 12 2Z'/>", "<path transform='translate(2.16 2.25) scale(.82)' d='M12 6.7C12.6 10.3 14.2 11.9 17.8 12.5C14.2 13.1 12.6 14.7 12 18.3C11.4 14.7 9.8 13.1 6.2 12.5C9.8 11.9 11.4 10.3 12 6.7Z'/>");
/** A screen, and a pin on it. */
export const LightboxMark = app("#f59211", "<rect x='2' y='2.5' width='17' height='15' rx='4.5'/>", "<circle cx='16' cy='14' r='1.7'/>", "<path d='M16 8.5A5.5 5.5 0 0 1 21.5 14C21.5 17.1 19.2 19.7 16.9 21.5A1.5 1.5 0 0 1 15.1 21.5C12.8 19.7 10.5 17.1 10.5 14A5.5 5.5 0 0 1 16 8.5Z'/>");
/** What was read and approved. */
export const PrsummaryMark = app("#4aab40", "<rect x='3' y='2' width='15.5' height='19' rx='4.5'/>", "<l d='M7 7H14.3M7 10.6H10.2M14.3 16.7L15.8 18.1L18.6 15'/>", "<circle cx='16.5' cy='16.5' r='5.3'/>");
/** A plan, and what it is drawn with. */
export const BlueprintsMark = app("#4a78ea", "<rect x='2' y='3' width='17' height='14' rx='4.5'/>", "<l d='M12.7 14.3V18.2H16.2'/>", "<path d='M9.5 8.5A1.3 1.3 0 0 1 11.7 7.6L21.5 18.7A1.7 1.7 0 0 1 20.2 21.5H11.5A2 2 0 0 1 9.5 19.5Z'/>");
/** Parts, and the one to take. */
export const RegistryMark = app("#726bf5", "<rect x='8.6' y='1.9' width='6.8' height='6.8' rx='1.9' transform='rotate(45 12 5.3)'/><rect x='1.9' y='8.6' width='6.8' height='6.8' rx='1.9' transform='rotate(45 5.3 12)'/><rect x='15.3' y='8.6' width='6.8' height='6.8' rx='1.9' transform='rotate(45 18.7 12)'/>", "<rect x='9.4' y='16.1' width='5.2' height='5.2' rx='1.5' transform='rotate(45 12 18.7)'/>");
