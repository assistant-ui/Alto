// Alto, the shell's mascot, and its mark (public/icons/icon.svg is this face, still; the PNGs beside it are drawn from
// it): a circle with two dot eyes. It holds still. Drawn in the ink and the ground, so it reads on any wallpaper, light or dark.
export function AltoFace({ size = 48 }: { size?: number }) {
  return (
    <svg viewBox="0 0 40 40" className="alto-face block flex-none overflow-visible" width={size} height={size} aria-hidden>
      <circle cx="20" cy="20" r="20" className="alto-face-head fill-solid" />
      <g className="alto-face-eyes fill-background">
        <circle cx="15.2" cy="17.5" r="3" />
        <circle cx="24.8" cy="17.5" r="3" />
      </g>
    </svg>
  );
}
