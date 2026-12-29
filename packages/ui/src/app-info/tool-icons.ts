// An icon for each tool an app gives agents, and each event it tells them of. They have none of their own: it is found by the
// words of the name.
import {
  Activity01Icon,
  Analytics01Icon,
  ArrowReloadHorizontalIcon,
  ArrowTurnBackwardIcon,
  BubbleChatIcon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Comment01Icon,
  Clock01Icon,
  Copy01Icon,
  DashboardSquare01Icon,
  Delete02Icon,
  Edit02Icon,
  File01Icon,
  FileExportIcon,
  Flag01Icon,
  FloppyDiskIcon,
  GameController03Icon,
  GridViewIcon,
  HashtagIcon,
  Image01Icon,
  InformationCircleIcon,
  LayoutTable01Icon,
  LeftToRightListBulletIcon,
  Link01Icon,
  MagicWand01Icon,
  MapsIcon,
  Move01Icon,
  Note01Icon,
  Notification03Icon,
  PaintBrush01Icon,
  PencilEdit01Icon,
  PlayIcon,
  PlusSignIcon,
  Presentation01Icon,
  Progress03Icon,
  RouteIcon,
  RulerIcon,
  SentIcon,
  Settings01Icon,
  SmileIcon,
  SourceCodeIcon,
  TextIcon,
  Tick02Icon,
  Undo02Icon,
  UserMultipleIcon,
  ViewIcon,
  Wrench01Icon,
} from "@hugeicons/core-free-icons";
import type { IconSvgElement } from "@hugeicons/react";
import type { AppTool } from "./says";

/** What a tool does, by the word it starts with. */
const DOES: Readonly<Record<string, IconSvgElement>> = {
  answer: ArrowTurnBackwardIcon,
  apply: CheckmarkCircle02Icon,
  cancel: Cancel01Icon,
  change: Edit02Icon,
  claim: Flag01Icon,
  copy: Copy01Icon,
  craft: MagicWand01Icon,
  delete: Delete02Icon,
  edit: Edit02Icon,
  export: FileExportIcon,
  finish: CheckmarkCircle02Icon,
  log: Activity01Icon,
  make: PlusSignIcon,
  mark: Tick02Icon,
  move: Move01Icon,
  paint: PaintBrush01Icon,
  play: PlayIcon,
  post: SentIcon,
  progress: Progress03Icon,
  propose: RulerIcon,
  react: SmileIcon,
  remove: Delete02Icon,
  rename: TextIcon,
  reply: ArrowTurnBackwardIcon,
  resolve: CheckmarkCircle02Icon,
  revise: ArrowReloadHorizontalIcon,
  save: FloppyDiskIcon,
  send: SentIcon,
  start: PlayIcon,
  undo: Undo02Icon,
  withdraw: Cancel01Icon,
  write: PencilEdit01Icon,
};
/** What it is about, by any word of its name, one or several of them: for a tool that only adds, sets or reads that. */
const ABOUT: Readonly<Record<string, IconSvgElement>> = {
  app: DashboardSquare01Icon,
  blueprint: LayoutTable01Icon,
  board: GridViewIcon,
  channel: HashtagIcon,
  code: SourceCodeIcon,
  comment: Comment01Icon,
  file: File01Icon,
  game: GameController03Icon,
  image: Image01Icon,
  info: InformationCircleIcon,
  map: MapsIcon,
  member: UserMultipleIcon,
  proposal: RulerIcon,
  review: CheckmarkCircle02Icon,
  session: Activity01Icon,
  setting: Settings01Icon,
  slide: Presentation01Icon,
  stroke: PaintBrush01Icon,
  summary: Note01Icon,
  thread: BubbleChatIcon,
  trace: RouteIcon,
  transcript: Note01Icon,
  usage: Analytics01Icon,
};
/** Where nothing it is about is known. */
const ELSE: Readonly<Record<string, IconSvgElement>> = { add: PlusSignIcon, create: PlusSignIcon, new: PlusSignIcon, set: Edit02Icon, update: Edit02Icon, list: LeftToRightListBulletIcon, get: ViewIcon, read: ViewIcon };

/** What happened, by any word of an event's name. */
const HAPPENED: Readonly<Record<string, IconSvgElement>> = {
  added: PlusSignIcon,
  answered: ArrowTurnBackwardIcon,
  bound: Link01Icon,
  changed: Edit02Icon,
  decided: CheckmarkCircle02Icon,
  game: GameController03Icon,
  marked: Tick02Icon,
  message: BubbleChatIcon,
  missed: Flag01Icon,
  moved: Move01Icon,
  post: SentIcon,
  posted: SentIcon,
  proposed: RulerIcon,
  queued: Clock01Icon,
  removed: Delete02Icon,
  replaced: ArrowReloadHorizontalIcon,
};

const of = (icons: Readonly<Record<string, IconSvgElement>>, word: string) => (Object.hasOwn(icons, word) ? icons[word] : undefined);
const wordsOf = (name: string) =>
  name
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);
export function toolIcon({ name, does }: AppTool): IconSvgElement {
  const words = wordsOf(name);
  const about = words.map((w) => of(ABOUT, w) ?? of(ABOUT, w.replace(/ies$/, "y").replace(/s$/, ""))).find(Boolean);
  return of(DOES, words[0] ?? "") ?? about ?? of(ELSE, words[0] ?? "") ?? (does === "destroys" ? Delete02Icon : does === "reads" ? ViewIcon : Wrench01Icon);
}
export const eventIcon = ({ name }: { name: string }): IconSvgElement =>
  wordsOf(name)
    .map((w) => of(HAPPENED, w))
    .find(Boolean) ?? Notification03Icon;
