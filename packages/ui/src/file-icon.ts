// The icon a file is drawn as: one for each kind of file, by the app it is of. It says the kind of file, never what is
// in this one. Browse draws its files with it, and so does Alto's shell (its sidebar, tabs, Search, Library, Trash and
// Home), so a file looks the same in all of them. The icons are Hugeicons', as every icon here is.
import {
  BlueprintIcon,
  Brain02Icon,
  Calendar03Icon,
  ComputerTerminal01Icon,
  Database01Icon,
  Edit01Icon,
  File01Icon,
  File02Icon,
  GalleryThumbnailsIcon,
  GeometricShapes01Icon,
  GitBranchIcon,
  Idea01Icon,
  Note01Icon,
  PaintBoardIcon,
  PenTool03Icon,
  Presentation01Icon,
  Route01Icon,
  SourceCodeIcon,
  SparklesIcon,
  StickyNote01Icon,
  TextIcon,
  UserGroupIcon,
  ViewIcon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";

/** By the app's extension, else by the last part of its DID. */
const ICONS = new Map<string, IconSvgElement>([
  ["artifact", SparklesIcon],
  ["bakeoff", ComputerTerminal01Icon],
  ["baseline", Note01Icon],
  ["blueprints", BlueprintIcon],
  ["braindump", Brain02Icon],
  ["calendar", Calendar03Icon],
  ["canvas", GeometricShapes01Icon],
  ["community", UserGroupIcon],
  ["docs", File02Icon],
  ["draw", Edit01Icon],
  ["frame", PenTool03Icon],
  ["harvest", Idea01Icon],
  ["ide", SourceCodeIcon],
  ["kit", PaintBoardIcon],
  ["lightbox", GalleryThumbnailsIcon],
  ["md", TextIcon],
  ["pages", File01Icon],
  ["preview", ViewIcon],
  ["repo", GitBranchIcon],
  ["slides", Presentation01Icon],
  ["stickies", StickyNote01Icon],
  ["tracehub", Route01Icon],
  ["tracelake", Database01Icon],
]);

/** A file's icon: its kind's, or a plain page for a kind that has none of its own. */
export const fileIcon = (app: { did: string; ext?: string }): IconSvgElement => ICONS.get(app.ext ?? "") ?? ICONS.get(app.did.split(":").at(-1)!) ?? File01Icon;
