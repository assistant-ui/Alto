// A folder's picture: one drawing, in the color and with the icon the person gave it, for Browse and Alto's Home. It is
// drawn as the apps' icons are: soft shapes over each other, lighter at the back. Its host keeps the two by the names
// below (workers/cloud/files/drive/tree.ts), so a name stays what it is once a folder has it; one not known here is as none.
import {
  Airplane01Icon,
  ArchiveIcon,
  Book02Icon,
  Bookmark01Icon,
  Briefcase01Icon,
  BulbIcon,
  Calendar03Icon,
  Camera01Icon,
  Car01Icon,
  ChartLineData01Icon,
  Dumbbell01Icon,
  FavouriteIcon,
  GameController03Icon,
  GiftIcon,
  Globe02Icon,
  Home01Icon,
  Image01Icon,
  Invoice01Icon,
  Leaf01Icon,
  Mail01Icon,
  Mortarboard01Icon,
  MusicNote01Icon,
  PaintBrush01Icon,
  Restaurant01Icon,
  Rocket01Icon,
  ShoppingBag01Icon,
  SourceCodeIcon,
  StarIcon,
  UserMultipleIcon,
  Video01Icon,
  Wallet01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

/** How a folder looks, by the names below. Without a color it is blue, and without an icon it has none. */
export interface FolderLook {
  color?: string;
  icon?: string;
}

/** Its tones: the back's two, then the front's three, each from the top left. The front's middle one is the color as a swatch. */
export const FOLDER_COLORS = [
  { value: "", label: "Blue", tones: ["#8FCBFF", "#4F9DF2", "#7CC4FF", "#3E97F0", "#1F6FD6"] },
  { value: "teal", label: "Teal", tones: ["#8DE6E1", "#3CC3C6", "#6FDDDA", "#22B3BC", "#0B8296"] },
  { value: "green", label: "Green", tones: ["#A5EBB4", "#55C878", "#86DF9C", "#38B867", "#178A4C"] },
  { value: "yellow", label: "Yellow", tones: ["#FFE08F", "#F7BE3E", "#FFD766", "#F8B422", "#DE8A0C"] },
  { value: "orange", label: "Orange", tones: ["#FFCB9E", "#FF9A54", "#FFB278", "#FB8436", "#DD5B14"] },
  { value: "red", label: "Red", tones: ["#FFB3A8", "#FF7467", "#FF968A", "#F25548", "#C82D2E"] },
  { value: "pink", label: "Pink", tones: ["#FFBADB", "#F87BB4", "#FF9BC9", "#EE5C9F", "#C5327A"] },
  { value: "purple", label: "Purple", tones: ["#D3BCFF", "#A47CF5", "#BC9BFF", "#8E62EE", "#6638C6"] },
  { value: "gray", label: "Gray", tones: ["#C9D0DA", "#99A4B3", "#B5BECB", "#8490A1", "#5C6879"] },
] as const;

export const FOLDER_ICONS = [
  { value: "work", label: "Work", icon: Briefcase01Icon },
  { value: "home", label: "Home", icon: Home01Icon },
  { value: "star", label: "Star", icon: StarIcon },
  { value: "heart", label: "Heart", icon: FavouriteIcon },
  { value: "bookmark", label: "Bookmark", icon: Bookmark01Icon },
  { value: "idea", label: "Ideas", icon: BulbIcon },
  { value: "launch", label: "Launch", icon: Rocket01Icon },
  { value: "people", label: "People", icon: UserMultipleIcon },
  { value: "mail", label: "Mail", icon: Mail01Icon },
  { value: "calendar", label: "Calendar", icon: Calendar03Icon },
  { value: "chart", label: "Reports", icon: ChartLineData01Icon },
  { value: "money", label: "Money", icon: Wallet01Icon },
  { value: "receipt", label: "Receipts", icon: Invoice01Icon },
  { value: "code", label: "Code", icon: SourceCodeIcon },
  { value: "design", label: "Design", icon: PaintBrush01Icon },
  { value: "archive", label: "Archive", icon: ArchiveIcon },
  { value: "photo", label: "Pictures", icon: Image01Icon },
  { value: "camera", label: "Camera", icon: Camera01Icon },
  { value: "video", label: "Video", icon: Video01Icon },
  { value: "music", label: "Music", icon: MusicNote01Icon },
  { value: "game", label: "Games", icon: GameController03Icon },
  { value: "book", label: "Books", icon: Book02Icon },
  { value: "school", label: "School", icon: Mortarboard01Icon },
  { value: "world", label: "World", icon: Globe02Icon },
  { value: "travel", label: "Travel", icon: Airplane01Icon },
  { value: "car", label: "Car", icon: Car01Icon },
  { value: "food", label: "Food", icon: Restaurant01Icon },
  { value: "shopping", label: "Shopping", icon: ShoppingBag01Icon },
  { value: "gift", label: "Gifts", icon: GiftIcon },
  { value: "fitness", label: "Fitness", icon: Dumbbell01Icon },
  { value: "nature", label: "Nature", icon: Leaf01Icon },
] as const;

/** A Hugeicons icon as SVG's own words: it is given as React's. */
const drawn = (icon: (typeof FOLDER_ICONS)[number]["icon"]) =>
  icon
    .map(([tag, attrs]) => {
      const said = Object.entries(attrs).filter(([name]) => name !== "key");
      return `<${tag} ${said.map(([name, value]) => `${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${value}"`).join(" ")}/>`;
    })
    .join("");

const fade = (id: string, tones: readonly string[]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1">${tones.map((tone, i) => `<stop offset="${i / (tones.length - 1)}" stop-color="${tone}"/>`).join("")}</linearGradient>`;

const pictures = new Map<string, string>();
/** A location's picture: a drive, with an icon of where it is. Leave that out below about 32 pixels. */
export function drivePicture(icon?: IconSvgElement): string {
  const mark = icon ? drawn(icon) : "";
  const key = `drive ${mark}`;
  const had = pictures.get(key);
  if (had) return had;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs>${fade("t", ["#C3CDDB", "#93A0B4", "#76849A"])}${fade("b", ["#66748A", "#414C5E"])}</defs>` +
    // Its front, with a light on, under its top.
    `<rect x="24" y="96" width="208" height="130" rx="34" fill="url(#b)"/>` +
    `<rect x="24" y="30" width="208" height="150" rx="34" fill="url(#t)"/>` +
    `<rect x="52" y="196" width="72" height="12" rx="6" fill="#fff" opacity="0.28"/><circle cx="198" cy="202" r="9" fill="#5FE39A"/>` +
    (mark ? `<g transform="translate(74 51) scale(4.5)" color="#fff" fill="none">${mark}</g>` : "") +
    `</svg>`;
  const picture = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  pictures.set(key, picture);
  return picture;
}
/** A folder's picture, as an image's address. `part`: its front alone, or what is behind that, for one that opens. `small`: it is under about 32 pixels, where its icon fills the front, in heavier lines. */
export function folderPicture({ color = "", icon = "" }: FolderLook = {}, part?: "back" | "front", small = false): string {
  const key = `${color} ${icon} ${part ?? ""} ${small}`;
  const had = pictures.get(key);
  if (had) return had;
  const { tones } = FOLDER_COLORS.find((c) => c.value === color) ?? FOLDER_COLORS[0];
  const mark = FOLDER_ICONS.find((i) => i.value === icon);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256"><defs>${fade("b", tones.slice(0, 2))}${fade("f", tones.slice(2))}</defs>` +
    // The back with its tab, a sheet of paper, and the front over them.
    (part === "front"
      ? ""
      : `<path d="M18 66Q18 34 50 34H88Q102 34 112 44L120 52Q130 62 144 62H206Q238 62 238 94V190H18Z" fill="url(#b)"/>` +
        `<rect x="40" y="80" width="176" height="90" rx="18" fill="#fff" opacity="0.92"/>`) +
    (part === "back" ? "" : `<rect x="18" y="102" width="220" height="124" rx="32" fill="url(#f)"/>`) +
    (mark && part !== "back" ? `<g transform="${small ? "translate(62 98) scale(5.5)" : "translate(80 116) scale(4)"}" color="#fff" fill="none">${small ? drawn(mark.icon).replace(/stroke-width="[^"]*"/g, 'stroke-width="2.4"') : drawn(mark.icon)}</g>` : "") +
    `</svg>`;
  const picture = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  pictures.set(key, picture);
  return picture;
}
