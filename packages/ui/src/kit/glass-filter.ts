// The bend in glass, for what draws glass without the piece (glass.tsx) and its CSS: Registry's frames.

/** What the glass bends: how far each point's picture comes from, across in red and down in blue. Gray, the middle, stays where it is. */
function glassMap(width: number, height: number, radius: number) {
  const edge = Math.min(width, height) * 0.06;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="r" x1="1" x2="0"><stop stop-color="#000"/><stop offset="1" stop-color="red"/></linearGradient><linearGradient id="b" x2="0" y2="1"><stop stop-color="#000"/><stop offset="1" stop-color="blue"/></linearGradient></defs><path d="M0 0h${width}v${height}H0z"/><rect width="${width}" height="${height}" rx="${radius}" fill="url(#r)"/><rect width="${width}" height="${height}" rx="${radius}" fill="url(#b)" style="mix-blend-mode:difference"/><rect x="${edge}" y="${edge}" width="${width - edge * 2}" height="${height - edge * 2}" rx="${radius}" fill="#808080" fill-opacity=".93" style="filter:blur(8px)"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** The SVG filter that bends what is behind an element, as it is now, called `id`: for its `backdrop-filter`, as url(#id). None while it has no size. */
export function glassFilter(id: string, self: HTMLElement): string | undefined {
  const [width, height] = [self.offsetWidth, self.offsetHeight];
  if (!width || !height) return;
  const radius = Math.min(parseFloat(getComputedStyle(self).borderTopLeftRadius) || 0, height / 2);
  return `<filter id="${id}" x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB"><feImage href="${glassMap(width, height, radius)}" width="${width}" height="${height}" preserveAspectRatio="none" result="map"/><feDisplacementMap in="SourceGraphic" in2="map" scale="-64" xChannelSelector="R" yChannelSelector="B"/></filter>`;
}
