// Where the map and its search come from: open data, with no keys. TILES is the one setting: a Protomaps basemap
// archive (PMTiles) that any server with range requests and CORS serves. On the dev server it is the extract
// `apps/maps/tiles.sh dev` cuts, and in a build the planet `tiles.sh host` puts on Alto's bucket (apps/maps/README.md).

/** The basemap: OpenStreetMap as vector tiles, one PMTiles archive. */
export const TILES = import.meta.env.DEV ? "/tiles/dev.pmtiles" : "https://tiles.alto-os.com/planet.pmtiles";
/** The basemap's fonts and icons, which Protomaps serves for free. */
export const ASSETS = "https://protomaps.github.io/basemaps-assets";
/** Elevation for hills and terrain: Mapterhorn's tiles (Terrarium encoding), free and open. */
export const TERRAIN = "https://tiles.mapterhorn.com/tilejson.json";
/** The same elevation tiles by address, for the ground's shade the page works out itself (occlusion.worker.ts). */
export const DEM_TILES = "https://tiles.mapterhorn.com/{z}/{x}/{y}.webp";
/** Places by name as they're typed: Photon, komoot's open search over OpenStreetMap. Its public server asks for fair use, so the page waits for a pause in typing. */
export const SEARCH = "https://photon.komoot.io/api/";
/** The same server's nearest address to a point, for a place picked on the map. */
export const REVERSE = "https://photon.komoot.io/reverse";

/** Who the map's data is from, as each asks to be named. */
export const CREDITS = [
  { name: "OpenStreetMap", href: "https://www.openstreetmap.org/copyright" },
  { name: "Protomaps", href: "https://protomaps.com" },
  // The basemap's landcover layer is ESA WorldCover, which is CC BY 4.0.
  { name: "ESA WorldCover", href: "https://esa-worldcover.org" },
  { name: "Mapterhorn", href: "https://mapterhorn.com/attribution" },
];
