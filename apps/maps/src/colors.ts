// The basemap's colors in each theme, from the kit's tokens (packages/ui/src/kit/kit.css): land a shade under the page's
// ground, roads in its surface and line grays, labels in its inks, and water and parks the only standing color, quiet.
// Each pair is kept apart by what eyes need (ΔE00 10 between areas, 15 L* along a 2px road, 4.5:1 for labels), and the
// lights the 3D buildings and hills are drawn in are white, so nothing is tinted that the kit doesn't tint.
import { namedFlavor, type Flavor } from "@protomaps/basemaps";
import type { LightSpecification } from "maplibre-gl";

/** Every key of `colors` (a flavor, or its POI colors) that `pattern` matches, set to `color`. */
const all = (colors: object, pattern: RegExp, color: string) => Object.fromEntries(Object.keys(colors).filter((key) => pattern.test(key)).map((key) => [key, color]));

export type Theme = {
  flavor: Flavor;
  /** What lights the buildings: from the viewer's lower left, so each wall of a box gets its own tone. */
  light: LightSpecification;
  /** The 3D buildings' colors by height in meters. */
  buildings: [number, string][];
  /** Walls darken toward their foot in dark only: in light they stay one tone, which reads cleaner on pale ground. */
  wallGradient: boolean;
  /** The broad hills' shadow and highlight at each of their four lights, strongest first. */
  shadows: string[];
  highlights: string[];
  /** The fine hills' shadow and highlight. */
  detail: [string, string];
  /** Distance and low ground fade toward this. */
  haze: string;
  /** How strongly the ground's shade where the sky can't reach is drawn. */
  occlusion: number;
};

const dark = namedFlavor("dark");
const light = namedFlavor("light");

export const THEMES: Record<"dark" | "light", Theme> = {
  dark: {
    flavor: {
      ...dark,
      ...all(dark, /casing/, "#0f0f0f"),
      ...all(dark, /_halo$/, "#1c1c1c"),
      earth: "#1c1c1c",
      water: "#0b1b2f",
      background: "#0b1b2f",
      park_a: "#16291c",
      park_b: "#16291c",
      wood_a: "#15261a",
      wood_b: "#15261a",
      scrub_a: "#16291c",
      scrub_b: "#16291c",
      hospital: "#232323",
      school: "#232323",
      industrial: "#232323",
      other: "#3d3d3d",
      minor_service: "#363636",
      minor_a: "#3d3d3d",
      minor_b: "#3d3d3d",
      link: "#4a4a4a",
      major: "#4a4a4a",
      highway: "#5a5a5a",
      bridges_other: "#3d3d3d",
      bridges_minor: "#3d3d3d",
      bridges_link: "#4a4a4a",
      bridges_major: "#4a4a4a",
      bridges_highway: "#5a5a5a",
      buildings: "#3e3e3e",
      pedestrian: "#262626",
      beach: "#232323",
      zoo: "#16291c",
      railway: "#4a4a4a",
      boundaries: "#5c5c5c",
      city_label: "#f3f3f3",
      state_label: "#b0b0b0",
      country_label: "#b0b0b0",
      // Road names cross the buildings in 3D, so they are light enough to read on the lightest roof as well as the ground.
      roads_label_minor: "#e6e6e6",
      roads_label_major: "#e6e6e6",
      subplace_label: "#b0b0b0",
      address_label: "#8f8f8f",
      ocean_label: "#8aa3bf",
      pois: { ...all(dark.pois!, /./, "#b0b0b0"), green: "#8fbf98", blue: "#8aa3bf", lapis: "#8aa3bf" } as NonNullable<Flavor["pois"]>,
      landcover: { ...dark.landcover!, forest: "#15261a", grassland: "#16291c", farmland: "#1f1f1f", scrub: "#1a241c", barren: "#212121", glacier: "#262626", urban_area: "#1c1c1c" },
    },
    light: { anchor: "viewport", position: [1.2, 210, 40], color: "#ffffff", intensity: 0.3 },
    // Lighter as they rise, up to 40m: a lighter roof than that would take road names under 4.5:1.
    buildings: [
      [0, "#3e3e3e"],
      [40, "#4c4c4c"],
    ],
    wallGradient: true,
    shadows: ["rgba(0,0,0,0.5)", "rgba(0,0,0,0.22)", "rgba(0,0,0,0.16)", "rgba(0,0,0,0.1)"],
    highlights: ["rgba(255,255,255,0.2)", "rgba(255,255,255,0.09)", "rgba(255,255,255,0.06)", "rgba(255,255,255,0.03)"],
    detail: ["rgba(0,0,0,0.35)", "rgba(255,255,255,0.08)"],
    haze: "#222222",
    occlusion: 0.6,
  },
  light: {
    flavor: {
      ...light,
      ...all(light, /^(?!tunnel).*casing/, "#c6c6c6"),
      ...all(light, /_halo$/, "#ededed"),
      earth: "#ededed",
      background: "#c3d3e3",
      water: "#c3d3e3",
      park_a: "#d4e5d0",
      park_b: "#c9dfc4",
      wood_a: "#d0e2cb",
      wood_b: "#c9dfc4",
      scrub_a: "#d4e5d0",
      scrub_b: "#c9dfc4",
      hospital: "#e9e9e9",
      school: "#e9e9e9",
      industrial: "#e9e9e9",
      other: "#ffffff",
      minor_service: "#ffffff",
      minor_a: "#ffffff",
      minor_b: "#ffffff",
      link: "#ffffff",
      major: "#ffffff",
      highway: "#ffffff",
      bridges_other: "#ffffff",
      bridges_minor: "#ffffff",
      bridges_link: "#ffffff",
      bridges_major: "#ffffff",
      bridges_highway: "#ffffff",
      buildings: "#c4c4c4",
      pedestrian: "#f7f7f7",
      sand: "#ebebeb",
      beach: "#ebebeb",
      aerodrome: "#e9e9e9",
      runway: "#fafafa",
      zoo: "#d4e5d0",
      railway: "#b5b5b5",
      boundaries: "#adadad",
      city_label: "#171717",
      state_label: "#666666",
      country_label: "#666666",
      roads_label_minor: "#666666",
      roads_label_major: "#666666",
      subplace_label: "#666666",
      address_label: "#6b6b6b",
      ocean_label: "#4f6880",
      pois: { ...all(light.pois!, /./, "#666666"), green: "#3f6646", blue: "#4f6880", lapis: "#4f6880" } as NonNullable<Flavor["pois"]>,
      landcover: { ...light.landcover!, forest: "#d0e2cb", grassland: "#d4e5d0", farmland: "#ececec", scrub: "#dfe7dc", barren: "#ebebeb", glacier: "#fafafa", urban_area: "#ededed" },
    },
    // Roofs sit just above the ground's lightness and walls step down from them, the shaded ones darker, so the roof edge
    // carries each building's shape. One gray at every height: darker towers read as fog on pale ground.
    light: { anchor: "viewport", position: [1.2, 210, 20], color: "#ffffff", intensity: 0.16 },
    buildings: [[0, "#f7f7f7"]],
    wallGradient: false,
    shadows: ["rgba(0,0,0,0.32)", "rgba(0,0,0,0.14)", "rgba(0,0,0,0.1)", "rgba(0,0,0,0.07)"],
    highlights: ["rgba(255,255,255,0.35)", "rgba(255,255,255,0.15)", "rgba(255,255,255,0.1)", "rgba(255,255,255,0.05)"],
    detail: ["rgba(0,0,0,0.25)", "rgba(255,255,255,0.15)"],
    haze: "#fafafa",
    occlusion: 0.8,
  },
};
