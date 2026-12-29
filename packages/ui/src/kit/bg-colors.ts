// The wallpapers' colors (bg.tsx), apart from the shader that moves them: for a small picture of one, and for what
// shows a wallpaper's colors before the shader is there.

type Look = { light: string[]; dark: string[] };

/** The wallpapers by name. Five colors each: the light ones airy, the dark ones deep with one that glows. Then the muted ones, close to grey. */
export const BACKGROUNDS = {
  dawn: { light: ["#ffe6cf", "#ffc2b0", "#f6b3d6", "#c3ceff", "#fff6e6"], dark: ["#160d2e", "#522252", "#a8474b", "#252d68", "#0b0819"] },
  sky: { light: ["#dceeff", "#a9d1ff", "#82b4ff", "#cdc8ff", "#f4faff"], dark: ["#06122e", "#0d3788", "#1c66c8", "#291e6c", "#030712"] },
  meadow: { light: ["#e6f8d8", "#b3ebc0", "#84d9b3", "#f4f3c0", "#d8f5ef"], dark: ["#041d18", "#0b5240", "#197f54", "#55631b", "#020d0a"] },
  dusk: { light: ["#ebdfff", "#cbbaff", "#ffc0de", "#ffd8ba", "#f8f1ff"], dark: ["#110a2a", "#3b1e70", "#7f2a71", "#b34f37", "#060418"] },
  lagoon: { light: ["#d7f6f5", "#9ce4e9", "#74c8ec", "#b3c0ff", "#f1fcfb"], dark: ["#031a21", "#0a5265", "#117c9a", "#24307f", "#020b10"] },
  ember: { light: ["#ffe5d7", "#ffbaa5", "#ff9fb0", "#ffd09a", "#fff3ea"], dark: ["#1e090e", "#701d28", "#b93e28", "#7f2763", "#0e0409"] },
  // The muted ones: grey, and greys with a little of a color in them.
  mist: { light: ["#eef0f2", "#dde2e8", "#cdd5de", "#e6e1db", "#f9fafb"], dark: ["#0c0d0f", "#1d2126", "#333941", "#2b2723", "#070708"] },
  graphite: { light: ["#f5f5f7", "#e9eaed", "#dcdee3", "#efeff1", "#ffffff"], dark: ["#09090a", "#161718", "#26282b", "#1e1e1f", "#040404"] },
  slate: { light: ["#e9edf2", "#d3dbe6", "#bcc8d8", "#dcdfe8", "#f6f8fa"], dark: ["#0a0d11", "#18202b", "#2a3848", "#22263a", "#06080b"] },
  sage: { light: ["#ecf0ea", "#d7dfd3", "#c3cfc2", "#e2e0d0", "#f7f9f6"], dark: ["#0b0e0c", "#1a231d", "#2c3a30", "#2c2d20", "#070908"] },
  sand: { light: ["#f2eee8", "#e6ddd0", "#d9cbb9", "#e8dcd6", "#faf8f5"], dark: ["#0f0d0b", "#26201a", "#3d3328", "#33262a", "#090807"] },
  mauve: { light: ["#efecf1", "#dfd8e4", "#cfc4d6", "#e6d8dc", "#f9f7fa"], dark: ["#0e0c10", "#221d29", "#382f42", "#35262e", "#080709"] },
} satisfies Record<string, Look>;

function seeded(name: string): Look {
  let hash = 0x811c9dc5;
  for (const letter of name) hash = Math.imul(hash ^ letter.charCodeAt(0), 0x01000193);
  const hue = (hash >>> 0) % 360;
  const at = (turn: number) => (hue + turn + 360) % 360;
  return {
    light: [`hsl(${hue} 90% 91%)`, `hsl(${at(28)} 88% 83%)`, `hsl(${at(-36)} 84% 79%)`, `hsl(${at(70)} 90% 86%)`, `hsl(${hue} 70% 97%)`],
    dark: [`hsl(${hue} 55% 10%)`, `hsl(${at(28)} 60% 24%)`, `hsl(${at(-36)} 62% 40%)`, `hsl(${at(70)} 50% 26%)`, `hsl(${hue} 50% 5%)`],
  };
}

/** A wallpaper's colors: one of BACKGROUNDS by its name, whatever its case, or the name's own. */
export function bgColors(name: string, dark = false) {
  const key = name.trim().toLowerCase();
  const look = (Object.hasOwn(BACKGROUNDS, key) && (BACKGROUNDS as Record<string, Look>)[key]) || seeded(key);
  return dark ? look.dark : look.light;
}

/** The colors as a still picture, in CSS: what is under the shader, and a swatch. */
export function bgGradient(colors: string[]) {
  return `radial-gradient(120% 90% at 15% 10%, ${colors[1]}, transparent 60%), radial-gradient(110% 90% at 95% 25%, ${colors[2]}, transparent 60%), radial-gradient(120% 90% at 50% 110%, ${colors[3]}, transparent 60%), ${colors[0]}`;
}
