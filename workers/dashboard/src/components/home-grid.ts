import type { HomePositions } from "../lib/apps";

type Point = { x: number; y: number };

const fraction = (distance: number, range: number) => Math.max(0, Math.min(distance / Math.max(1, range), 1));

/** Save the cell's top left relative to its range of travel, so it stays on screen when Home changes size. */
export function dropPoint(grid: HTMLElement, cell: HTMLElement) {
  const r = grid.getBoundingClientRect();
  const at = cell.getBoundingClientRect();
  return {
    x: fraction(at.left - r.left, r.width - at.width),
    y: fraction(at.top - r.top, r.height - at.height),
  };
}

/**
 * CSS still lays out all the icons, including new ones. Move the ones placed on open ground from their CSS cells
 * with translate, leaving transform to the live drag and slide. offsetLeft/Top give the cells before either move.
 */
export function positionIcons(grid: HTMLElement, positions: HomePositions) {
  const cells = [...grid.children] as HTMLElement[];
  const first = cells[0];
  if (!first || !first.offsetWidth) return;
  if (!positions.size) {
    for (const cell of cells) cell.style.translate = "";
    return;
  }

  const style = getComputedStyle(grid);
  const phone = style.gridAutoFlow === "row";
  const w = first.offsetWidth;
  const h = first.offsetHeight;
  const width = grid.clientWidth - w;
  const height = grid.clientHeight - h;
  const cols = phone ? style.gridTemplateColumns.split(" ").length : Math.max(1, Math.floor(grid.clientWidth / w));
  const dx = phone ? (style.justifyContent === "space-around" ? grid.clientWidth / cols : width / Math.max(1, cols - 1)) : w;
  const dy = h + parseFloat(style.rowGap);
  const rows = Math.max(1, Math.floor(height / dy) + 1);
  const natural = cells.map((cell) => ({ x: cell.offsetLeft, y: cell.offsetTop }));
  const slots = Array.from({ length: cols * rows }, (_, i) => ({
    x: natural[0].x + (phone ? 1 : -1) * (i % cols) * dx,
    y: Math.floor(i / cols) * dy,
  }));

  // Reserve saved positions first. A resize can bring two together, or a new app can fill a reserved cell.
  // Give either the nearest free slot. A crowded desktop may need every icon aligned to fit them all.
  const places: Point[] = [];
  const overlaps = (a: Point, b: Point) => Math.abs(a.x - b.x) < w - 1 && Math.abs(a.y - b.y) < h - 1;
  function arrange(align: boolean) {
    places.length = 0;
    const open = new Set(slots);
    const reserve = (i: number, want: Point) => {
      let at: Point | undefined;
      if (!align && !places.some((p) => overlaps(p, want))) at = want;
      else {
        let best = Infinity;
        for (const p of open) {
          const distance = (p.x - want.x) ** 2 + (p.y - want.y) ** 2;
          if (distance < best) {
            best = distance;
            at = p;
          }
        }
      }
      if (!at) return;
      places[i] = at;
      for (const p of open) if (overlaps(p, at)) open.delete(p);
    };
    cells.forEach((cell, i) => {
      const saved = positions.get(cell.dataset.id!);
      if (saved) reserve(i, { x: saved.x * width, y: saved.y * height });
    });
    natural.forEach((p, i) => {
      if (!places[i]) reserve(i, p);
    });
  }
  arrange(phone);
  if (!phone && cells.some((_, i) => !places[i])) arrange(true);
  cells.forEach((cell, i) => {
    const at = places[i] ?? natural[i];
    const x = at.x - natural[i].x;
    const y = at.y - natural[i].y;
    cell.style.translate = x || y ? `${x}px ${y}px` : "";
  });
}
