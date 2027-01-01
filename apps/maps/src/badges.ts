// Places' badges in the kit's pill look: a white circle with its hairline and soft shadow, the kind's Hugeicons glyph in
// the kit's icon gray. Color is left to what means something, the picked place in navy (map.tsx). They're drawn on a
// canvas the first time the map asks for one, so the map needs no sprite of its own for them. style.ts names them
// `badge:<theme>:<kind>`.
import Airplane01Icon from "@hugeicons/core-free-icons/Airplane01Icon";
import BeachIcon from "@hugeicons/core-free-icons/BeachIcon";
import BoatIcon from "@hugeicons/core-free-icons/BoatIcon";
import Book02Icon from "@hugeicons/core-free-icons/Book02Icon";
import Building03Icon from "@hugeicons/core-free-icons/Building03Icon";
import Bus01Icon from "@hugeicons/core-free-icons/Bus01Icon";
import Coffee02Icon from "@hugeicons/core-free-icons/Coffee02Icon";
import DrinkIcon from "@hugeicons/core-free-icons/DrinkIcon";
import Leaf01Icon from "@hugeicons/core-free-icons/Leaf01Icon";
import Location01Icon from "@hugeicons/core-free-icons/Location01Icon";
import Mail01Icon from "@hugeicons/core-free-icons/Mail01Icon";
import MaskIcon from "@hugeicons/core-free-icons/MaskIcon";
import Mortarboard02Icon from "@hugeicons/core-free-icons/Mortarboard02Icon";
import PaintBoardIcon from "@hugeicons/core-free-icons/PaintBoardIcon";
import Restaurant01Icon from "@hugeicons/core-free-icons/Restaurant01Icon";
import ShoppingBag01Icon from "@hugeicons/core-free-icons/ShoppingBag01Icon";
import ShoppingBasket01Icon from "@hugeicons/core-free-icons/ShoppingBasket01Icon";
import StarIcon from "@hugeicons/core-free-icons/StarIcon";
import Train01Icon from "@hugeicons/core-free-icons/Train01Icon";
import Tree06Icon from "@hugeicons/core-free-icons/Tree06Icon";
import type { Map as MapLibre } from "maplibre-gl";

type Glyph = typeof StarIcon;

/** The glyph of each kind; a kind not listed gets a pin. */
const GLYPHS: Record<string, Glyph> = {
  restaurant: Restaurant01Icon,
  fast_food: Restaurant01Icon,
  cafe: Coffee02Icon,
  bar: DrinkIcon,
  station: Train01Icon,
  bus_stop: Bus01Icon,
  aerodrome: Airplane01Icon,
  ferry_terminal: BoatIcon,
  park: Tree06Icon,
  garden: Tree06Icon,
  forest: Tree06Icon,
  zoo: Leaf01Icon,
  peak: Leaf01Icon,
  beach: BeachIcon,
  marina: BoatIcon,
  attraction: StarIcon,
  museum: Building03Icon,
  townhall: Building03Icon,
  theatre: MaskIcon,
  artwork: PaintBoardIcon,
  supermarket: ShoppingBasket01Icon,
  convenience: ShoppingBasket01Icon,
  books: Book02Icon,
  beauty: ShoppingBag01Icon,
  electronics: ShoppingBag01Icon,
  clothes: ShoppingBag01Icon,
  university: Mortarboard02Icon,
  school: Mortarboard02Icon,
  library: Book02Icon,
  post_office: Mail01Icon,
  building: Building03Icon,
  stadium: StarIcon,
};
/** The kit's --surface, the hairline and shadow of --shadow-pill, and --icon, in light and dark. */
const LOOK = {
  light: { fill: "#ffffff", line: "rgba(0,0,0,0.1)", shadow: "rgba(0,0,0,0.12)", ink: "#4f4f4f" },
  dark: { fill: "#262626", line: "rgba(255,255,255,0.12)", shadow: "rgba(0,0,0,0.5)", ink: "#c4c4c4" },
};

/** The badge's width in CSS pixels, the glyph's inside it, and the room around it for its shadow. */
const SIZE = 22;
const GLYPH = 14;
const ROOM = 2;

/** Draws a badge whenever the map asks for one it doesn't have, in either theme. */
export function drawBadges(map: MapLibre) {
  const ratio = Math.min(3, Math.max(2, devicePixelRatio));
  map.setMissingStyleImageResolver((id) => {
    const [prefix, theme, kind] = id.split(":");
    if (prefix !== "badge" || !kind) return;
    map.addImage(id, badge(LOOK[theme === "dark" ? "dark" : "light"], GLYPHS[kind] ?? Location01Icon, ratio), { pixelRatio: ratio });
  });
}

function badge(look: (typeof LOOK)["light"], glyph: Glyph, ratio: number): ImageData {
  const side = Math.ceil((SIZE + ROOM * 2) * ratio);
  const canvas = new OffscreenCanvas(side, side);
  const g = canvas.getContext("2d")!;
  g.scale(ratio, ratio);
  const mid = SIZE / 2 + ROOM;
  g.beginPath();
  g.arc(mid, mid, SIZE / 2 - 0.5, 0, Math.PI * 2);
  g.fillStyle = look.fill;
  g.shadowColor = look.shadow;
  g.shadowBlur = 3 * ratio;
  g.shadowOffsetY = 0.5 * ratio;
  g.fill();
  g.shadowColor = "transparent";
  g.strokeStyle = look.line;
  g.lineWidth = 1;
  g.stroke();
  g.translate(mid - GLYPH / 2, mid - GLYPH / 2);
  g.scale(GLYPH / 24, GLYPH / 24);
  g.strokeStyle = g.fillStyle = look.ink;
  g.lineCap = g.lineJoin = "round";
  for (const [tag, attrs] of glyph as unknown as [string, Record<string, string>][]) {
    const shape = new Path2D();
    if (tag === "path") shape.addPath(new Path2D(attrs.d));
    else if (tag === "circle") shape.arc(+attrs.cx, +attrs.cy, +attrs.r, 0, Math.PI * 2);
    else continue;
    if (attrs.fill && attrs.fill !== "none") g.fill(shape);
    // The glyph's line as it comes, as the kit draws it.
    g.lineWidth = +(attrs.strokeWidth ?? 1.5);
    if (attrs.stroke && attrs.stroke !== "none") g.stroke(shape);
  }
  return g.getImageData(0, 0, side, side);
}
