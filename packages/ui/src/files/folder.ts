// A folder's picture: one drawing, in the color and with the icon the person gave it, for Browse and Alto's Home. It is
// drawn as the kit's file and app marks are: flat and pale, with the color itself only in the
// icon. Its host's Drive keeps the two by the names below, so a name stays what it is once a folder has it; one not known
// here is as none.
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
import { filled } from "../kit/filled";

/** How a folder looks, by the names below. Without a color it is blue, and without an icon it has none. */
export interface FolderLook {
  color?: string;
  icon?: string;
}

/** What a folder's dialog changed of it, "" for a color or an icon taken off: the rest may be another by now, and stays. */
export const folderChange = (was: FolderLook & { name: string }, now: FolderLook & { name: string }): FolderLook & { name?: string } =>
  Object.fromEntries((["name", "color", "icon"] as const).flatMap((k) => ((now[k] ?? "") === (was[k] ?? "") ? [] : [[k, now[k] ?? ""]])));

/** Its back is `light`, its front is `pale`, and its icon is `strong`, which is the color as a swatch. */
export const FOLDER_COLORS = [
  { value: "", label: "Blue", light: "#85B8F9", pale: "#B8D6FB", strong: "#3B8CF5" },
  { value: "teal", label: "Teal", light: "#6FCBD0", pale: "#ABE1E4", strong: "#17ABB3" },
  { value: "green", label: "Green", light: "#7ECE9D", pale: "#B4E3C6", strong: "#2FB061" },
  { value: "yellow", label: "Yellow", light: "#FACF72", pale: "#FCE3AD", strong: "#F7B21B" },
  { value: "orange", label: "Orange", light: "#FBAD7C", pale: "#FDCFB3", strong: "#F97B2C" },
  { value: "red", label: "Red", light: "#F6948F", pale: "#FAC1BE", strong: "#F0524A" },
  { value: "pink", label: "Pink", light: "#F399C3", pale: "#F8C4DC", strong: "#EC5A9E" },
  { value: "purple", label: "Purple", light: "#B79CF4", pale: "#D5C5F9", strong: "#8B5FEE" },
  { value: "gray", label: "Gray", light: "#AEB6C1", pale: "#D0D5DB", strong: "#7D899B" },
] as const;

export const FOLDER_ICONS = [
  { value: "work", label: "Work", icon: filled(Briefcase01Icon, { soft: [0], full: [2, 3] }) },
  { value: "home", label: "Home", icon: filled(Home01Icon, { full: [0] }) },
  { value: "star", label: "Star", icon: filled(StarIcon, { full: [0] }) },
  { value: "heart", label: "Heart", icon: filled(FavouriteIcon, { full: [0] }) },
  { value: "bookmark", label: "Bookmark", icon: filled(Bookmark01Icon, { full: [0] }) },
  { value: "idea", label: "Ideas", icon: filled(BulbIcon, { soft: [0] }) },
  { value: "launch", label: "Launch", icon: filled(Rocket01Icon, { soft: [0], full: [1] }) },
  { value: "people", label: "People", icon: filled(UserMultipleIcon, { soft: [2, 3], full: [0, 1] }) },
  { value: "mail", label: "Mail", icon: filled(Mail01Icon, { soft: [1] }) },
  { value: "calendar", label: "Calendar", icon: filled(Calendar03Icon, { soft: [1] }) },
  { value: "chart", label: "Reports", icon: ChartLineData01Icon },
  { value: "money", label: "Money", icon: filled(Wallet01Icon, { soft: [1], full: [0, 2] }) },
  { value: "receipt", label: "Receipts", icon: filled(Invoice01Icon, { soft: [0] }) },
  { value: "code", label: "Code", icon: SourceCodeIcon },
  { value: "design", label: "Design", icon: filled(PaintBrush01Icon, { full: [0] }) },
  { value: "archive", label: "Archive", icon: filled(ArchiveIcon, { soft: [2], full: [0] }) },
  { value: "photo", label: "Pictures", icon: filled(Image01Icon, { soft: [1], full: [0] }) },
  { value: "camera", label: "Camera", icon: filled(Camera01Icon, { soft: [0], full: [1, 2] }) },
  { value: "video", label: "Video", icon: filled(Video01Icon, { soft: [0], full: [1, 2] }) },
  { value: "music", label: "Music", icon: filled(MusicNote01Icon, { full: [0, 1, 2] }) },
  { value: "game", label: "Games", icon: filled(GameController03Icon, { soft: [0] }) },
  { value: "book", label: "Books", icon: filled(Book02Icon, { soft: [1] }) },
  { value: "school", label: "School", icon: filled(Mortarboard01Icon, { soft: [1], full: [0] }) },
  { value: "world", label: "World", icon: filled(Globe02Icon, { soft: [0] }) },
  { value: "travel", label: "Travel", icon: filled(Airplane01Icon, { full: [0] }) },
  { value: "car", label: "Car", icon: filled(Car01Icon, { soft: [8], full: [7] }) },
  { value: "food", label: "Food", icon: filled(Restaurant01Icon, { full: [1, 3] }) },
  { value: "shopping", label: "Shopping", icon: filled(ShoppingBag01Icon, { soft: [0] }) },
  { value: "gift", label: "Gifts", icon: filled(GiftIcon, { soft: [0], full: [1, 2, 3] }) },
  { value: "fitness", label: "Fitness", icon: filled(Dumbbell01Icon, { full: [1, 2, 3] }) },
  { value: "nature", label: "Nature", icon: filled(Leaf01Icon, { soft: [0] }) },
] as const;

/** A Hugeicons icon as SVG's own words: it is given as React's. */
const drawn = (icon: IconSvgElement) =>
  icon
    .map(([tag, attrs]) => {
      const said = Object.entries(attrs).filter(([name]) => name !== "key");
      return `<${tag} ${said.map(([name, value]) => `${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${value}"`).join(" ")}/>`;
    })
    .join("");

const pictures = new Map<string, string>();
/** A location's picture: a drive, with an icon of where it is. Leave that out below about 32 pixels. */
export function drivePicture(icon?: IconSvgElement): string {
  const mark = icon ? drawn(icon) : "";
  const key = `drive ${mark}`;
  const had = pictures.get(key);
  if (had) return had;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">` +
    // Its front, with a light on, under its top.
    `<rect x="24" y="96" width="208" height="130" rx="34" fill="#8390A6"/>` +
    `<rect x="24" y="30" width="208" height="150" rx="34" fill="#CFD7E2"/>` +
    `<rect x="52" y="196" width="72" height="12" rx="6" fill="#fff" opacity="0.55"/><circle cx="198" cy="202" r="9" fill="#3CCB7F"/>` +
    (mark ? `<g transform="translate(74 51) scale(4.5)" color="#5C6B84" fill="none">${mark}</g>` : "") +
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
  const { light, pale, strong } = FOLDER_COLORS.find((c) => c.value === color) ?? FOLDER_COLORS[0];
  const mark = FOLDER_ICONS.find((i) => i.value === icon);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256">` +
    // The back with its tab, a sheet of paper, and the front over them.
    (part === "front"
      ? ""
      : `<path d="M18 66Q18 34 50 34H88Q102 34 112 44L120 52Q130 62 144 62H206Q238 62 238 94V190H18Z" fill="${light}"/>` +
        `<rect x="40" y="80" width="176" height="90" rx="18" fill="#fff" opacity="0.92"/>`) +
    (part === "back" ? "" : `<rect x="18" y="102" width="220" height="124" rx="32" fill="${pale}"/>`) +
    (mark && part !== "back" ? `<g transform="${small ? "translate(62 98) scale(5.5)" : "translate(80 116) scale(4)"}" color="${strong}" fill="none">${small ? drawn(mark.icon).replace(/stroke-width="[^"]*"/g, 'stroke-width="2.4"') : drawn(mark.icon)}</g>` : "") +
    `</svg>`;
  const picture = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  pictures.set(key, picture);
  return picture;
}
