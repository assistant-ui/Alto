// The map's style: Protomaps' layers in colors.ts's colors, with hills lit from many sides, 3D buildings that grow in
// as the map nears, places ranked so the few that matter win where labels collide, and labels in the kit's type: Geist
// (fonts.ts), in sentence case, ranked by ink more than size.
import { layers } from "@protomaps/basemaps";
import type { ExpressionSpecification, LayerSpecification, StyleSpecification } from "maplibre-gl";
import { THEMES } from "./colors";
import { FONT_FACES } from "./fonts";
import { ASSETS, TERRAIN } from "./sources";

/** Buildings rise from flat over this zoom range, as tall as OpenStreetMap says by its end. */
const RISE: [number, number] = [14.5, 15.5];
/** Mapterhorn covers the whole world down to this zoom, and only some of it closer: past it each tile is drawn larger. */
const DEM_ZOOM = 12;
/** The broad hills come from tiles no closer than this, drawn larger, which smooths the ground's small bumps away. */
const BROAD_ZOOM = 10;
/** The ground's worked-out shade (occlusion.ts) shows over this zoom range, fading in and out at its ends. */
const SHADE: [number, number] = [8, 12];

/** Which places win a crowded spot, first to last; a kind not listed comes after these. */
const RANKS: [number, string[]][] = [
  [0, ["aerodrome", "station", "bus_stop", "ferry_terminal"]],
  [10, ["attraction", "museum", "theatre", "artwork", "townhall"]],
  [20, ["park", "beach", "forest", "marina", "peak", "zoo", "garden"]],
  [30, ["supermarket", "convenience"]],
  [40, ["stadium", "university", "library", "school", "building"]],
  [50, ["restaurant", "fast_food", "cafe", "bar"]],
  [70, ["books", "beauty", "electronics", "clothes"]],
  [90, ["post_office", "toilets", "drinking_water", "bench", "animal"]],
];
/** Places this far down the ranks, the many food and shop kinds, show a zoom after the rest so they don't carpet a city. */
const LATER = RANKS.filter(([rank]) => rank >= 50 && rank < 90).flatMap(([, kinds]) => kinds);
/** Errands, such as post offices and their chains, and amenities: only once the map is close enough to walk it. */
const ERRANDS = RANKS.find(([rank]) => rank === 90)![1];
const ERRANDS_ZOOM = 18;
const NATURE = RANKS.find(([rank]) => rank === 20)![1];
/** Labels at street zooms in the kit's small sizes: places at 12, roads and the quiet ones (water, parks) at 11, the least it sets. Cities keep Protomaps' sizes. */
const TEXT = { place: 12, road: 11, quiet: 11 };
/** One-way arrows only once streets are wide enough to carry them without crowding their names. */
const ONEWAY_ZOOM = 17;

const kind: ExpressionSpecification = ["get", "kind"];
const rank: ExpressionSpecification = ["match", kind, ...RANKS.flatMap(([rank, kinds]) => [kinds, rank]), 80] as ExpressionSpecification;
/** Room kept clear around each place, less as the map nears and there is more of it. */
const room: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 16, 14, 17, 9, 18, 4];
/** Pixels between repeats of one road's name, wider than MapLibre's 250 so a street is named about once a screen. */
const roadSpacing: ExpressionSpecification = ["interpolate", ["linear"], ["zoom"], 15, 400, 18, 700];

/** A hex color with `alpha`. */
const fade = (hex: string, alpha: number) => `rgba(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(",")},${alpha})`;
/** `value` as buildings rise, from 0. */
const rising = (value: ExpressionSpecification): ExpressionSpecification => ["interpolate", ["linear"], ["zoom"], RISE[0], 0, RISE[1], value];

/** Places ranked, kept apart and labeled above their badge (badges.ts) first, with the most common kinds a zoom later. */
function places(layer: LayerSpecification, earth: string, theme: string): LayerSpecification {
  if (layer.type !== "symbol") return layer;
  const { "text-variable-anchor": _anchor, "text-offset": _offset, ...layout } = layer.layout ?? {};
  const shows: ExpressionSpecification = ["match", kind, ERRANDS, ERRANDS_ZOOM, ["+", ["get", "min_zoom"], ["match", kind, LATER, 1, 0]]];
  return {
    ...layer,
    filter: ["all", layer.filter as ExpressionSpecification, [">=", ["zoom"], shows]],
    layout: {
      ...layout,
      "icon-image": ["concat", `badge:${theme}:`, kind],
      "symbol-sort-key": ["+", ["*", ["get", "min_zoom"], 100], rank],
      "text-padding": room,
      "icon-padding": room,
      "text-variable-anchor-offset": ["bottom", [0, -1.15], "top", [0, 1.15], "left", [1.05, 0], "right", [-1.05, 0]],
      "text-size": ["match", kind, NATURE, TEXT.quiet, TEXT.place],
    },
    paint: { ...layer.paint, "text-halo-color": fade(earth, 0.85), "text-halo-width": 1.25, "text-halo-blur": 0.5 },
  };
}

/** Protomaps' other labels in the kit's sizes and in sentence case, with road names and one-way arrows thinned out. */
function tidy(layer: LayerSpecification): LayerSpecification {
  if (layer.type !== "symbol") return layer;
  // The kit has no all-caps, and so no tracking to open it up.
  const { "text-transform": _caps, "text-letter-spacing": _tracking, ...layout } = layer.layout ?? {};
  layer = { ...layer, layout };
  switch (layer.id) {
    case "roads_oneway":
      return { ...layer, minzoom: ONEWAY_ZOOM, paint: { ...layer.paint, "icon-opacity": 0.5 } };
    case "roads_labels_minor":
    case "roads_labels_major":
      return { ...layer, layout: { ...layout, "text-size": TEXT.road, "symbol-spacing": roadSpacing } };
    case "places_subplace":
      return { ...layer, layout: { ...layout, "text-size": ["interpolate", ["linear"], ["zoom"], 12, 11, 15, 13] } };
    case "water_label_lakes":
    case "water_waterway_label":
    case "earth_label_islands":
    case "roads_shields":
      return { ...layer, layout: { ...layout, "text-size": TEXT.quiet } };
    default:
      return layer;
  }
}

export function style(dark: boolean, tiles: string, lang: string): StyleSpecification {
  const theme = THEMES[dark ? "dark" : "light"];
  const { flavor } = theme;
  const base = layers("protomaps", flavor, { lang }).map((layer) => {
    if (layer.id === "buildings") return { ...layer, maxzoom: RISE[0] };
    if (layer.id === "pois") return places(layer, flavor.earth, dark ? "dark" : "light");
    return tidy(layer);
  });
  const dem = { type: "raster-dem", url: TERRAIN, encoding: "terrarium", tileSize: 512 } as const;
  const lit = { "hillshade-illumination-anchor": "map" } as const;
  // Above the land and its parks, under the water and the roads: the shade where the sky can't reach, broad forms lit as
  // a sky would, fine ones lightly over them, then haze that fades low ground's relief more than high ground's.
  const hills: LayerSpecification[] = [
    {
      id: "occlusion",
      type: "raster",
      source: "occlusion",
      minzoom: SHADE[0],
      maxzoom: SHADE[1] + 1,
      paint: {
        "raster-layer-blend": "multiply",
        "raster-opacity": ["interpolate", ["linear"], ["zoom"], SHADE[0], 0, SHADE[0] + 0.5, theme.occlusion, SHADE[1] + 0.5, theme.occlusion, SHADE[1] + 1, 0],
      },
    },
    {
      id: "hills-broad",
      type: "hillshade",
      source: "hills-broad",
      paint: {
        ...lit,
        "hillshade-method": "multidirectional",
        "hillshade-illumination-direction": [337, 300, 20, 250],
        "hillshade-illumination-altitude": [45, 35, 55, 30],
        "hillshade-shadow-color": theme.shadows,
        "hillshade-highlight-color": theme.highlights,
        "hillshade-exaggeration": 0.5,
      },
    },
    {
      id: "hills",
      type: "hillshade",
      source: "hills",
      paint: {
        ...lit,
        "hillshade-method": "igor",
        "hillshade-illumination-direction": 337,
        "hillshade-exaggeration": ["interpolate", ["linear"], ["zoom"], 6, 0.15, 10, 0.3, 12, 0.4],
        "hillshade-shadow-color": theme.detail[0],
        "hillshade-highlight-color": theme.detail[1],
      },
    },
    {
      id: "haze",
      type: "color-relief",
      source: "hills-broad",
      paint: { "color-relief-color": ["interpolate", ["linear"], ["elevation"], 0, fade(theme.haze, 0.12), 600, fade(theme.haze, 0.06), 1500, fade(theme.haze, 0)] },
    },
  ];
  const height: ExpressionSpecification = ["coalesce", ["get", "height"], 8];
  const buildings: LayerSpecification = {
    id: "buildings-3d",
    type: "fill-extrusion",
    source: "protomaps",
    "source-layer": "buildings",
    minzoom: RISE[0],
    filter: ["in", kind, ["literal", ["building", "building_part"]]],
    paint: {
      "fill-extrusion-color": ["interpolate-lab", ["linear"], height, ...theme.buildings.flat()] as ExpressionSpecification,
      "fill-extrusion-height": rising(height),
      "fill-extrusion-base": rising(["coalesce", ["get", "min_height"], 0]),
      "fill-extrusion-vertical-gradient": theme.wallGradient,
    },
  };
  const water = base.findIndex((layer) => layer.id === "water");
  const labels = base.findIndex((layer) => layer.type === "symbol");
  return {
    version: 8,
    "font-faces": FONT_FACES,
    glyphs: `${ASSETS}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${ASSETS}/sprites/v4/${dark ? "dark" : "light"}`,
    sources: {
      protomaps: { type: "vector", url: `pmtiles://${tiles}` },
      // Three sources of the same tiles: terrain and hillshade each keep their own, as MapLibre asks, and the broad hills
      // stop sooner. The browser fetches each tile once.
      "hills-broad": { ...dem, maxzoom: BROAD_ZOOM },
      occlusion: { type: "raster", tiles: ["occlusion://{z}/{x}/{y}"], tileSize: 512, minzoom: SHADE[0], maxzoom: SHADE[1] },
      hills: { ...dem, maxzoom: DEM_ZOOM },
      terrain: { ...dem, maxzoom: DEM_ZOOM },
    },
    layers: [...base.slice(0, water), ...hills, ...base.slice(water, labels), buildings, ...base.slice(labels)],
    light: theme.light,
    terrain: { source: "terrain", exaggeration: 1.3 },
    sky: {
      "sky-color": flavor.background,
      "horizon-color": theme.haze,
      "fog-color": theme.haze,
      "sky-horizon-blend": 0.6,
      "horizon-fog-blend": 0.5,
      "fog-ground-blend": 0.7,
    },
  };
}
