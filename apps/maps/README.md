# Maps

`apps/maps` is a detailed map of the world from open data, with search. Lists, plans and live sessions with other people
come next (PLAN.md).

- **The map** (`src/map.tsx`, loaded after the page draws): MapLibre GL over Protomaps' OpenStreetMap tiles, one PMTiles
  file read a range at a time, styled by `@protomaps/basemaps` in the kit's light or dark. Hills are shaded and raised
  from Mapterhorn's elevation tiles, and buildings stand in 3D from zoom 15.
- **Search** (`src/search.tsx`): Photon, komoot's open geocoder over OpenStreetMap, after a pause in typing, places near
  the view first. Picking one pins it and flies there.
- **Sources** (`src/sources.ts`): where the tiles, terrain, fonts and search come from. `TILES` is the one setting for the
  map's own tiles.
- **Tiles** (`tiles.sh`): `apps/maps/tiles.sh dev` cuts San Francisco and Marin (18 MB) from the latest daily build into
  `tiles/`, which git ignores and the dev server serves. `apps/maps/tiles.sh host` puts the whole planet (about 140 GB)
  on R2 at `https://tiles.alto-os.com/planet.pmtiles`; it says what it needs.

The `[maps]` log records the tile archive, startup time, search result counts and timings, and frames over 34 ms
while the map moves.

See it with no shell: `apps/maps/tiles.sh dev && pnpm app:stub maps`.
