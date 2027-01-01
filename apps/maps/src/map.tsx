// The map: MapLibre over the Protomaps basemap, with hills, terrain and 3D buildings (style.ts, sources.ts). A chunk of its own,
// which main.tsx starts loading before the file opens, so the page's first paint never waits for MapLibre.
//
// Logs, as `[maps]` in the console (the log panel, get_app_logs): the archive it reads, how long the map took to be
// ready, each tile or style that failed, and a slow frame while the map moves.
import "maplibre-gl/dist/maplibre-gl.css";
import Add01Icon from "@hugeicons/core-free-icons/Add01Icon";
import CompassIcon from "@hugeicons/core-free-icons/CompassIcon";
import InformationCircleIcon from "@hugeicons/core-free-icons/InformationCircleIcon";
import MapsIcon from "@hugeicons/core-free-icons/MapsIcon";
import MinusSignIcon from "@hugeicons/core-free-icons/MinusSignIcon";
import ThreeDViewIcon from "@hugeicons/core-free-icons/ThreeDViewIcon";
import { language_script_pairs } from "@protomaps/basemaps";
import { cx, Fold, GlassGroup, IconButton, Pop, useNarrow } from "alto-ui/kit";
import { useDark } from "alto-ui/kit/theme";
import { addProtocol, Map as MapLibre, Marker, setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { PMTiles, Protocol } from "pmtiles";
import { useEffect, useRef, useState } from "react";
import { drawBadges } from "./badges";
import { Credits, kindName } from "./place";
import "./occlusion";
import { TILES } from "./sources";
import { style } from "./style";

/** Where the map looks. */
export type View = { center: [number, number]; zoom: number; bearing: number; pitch: number };
/**
 * A place picked: its point, the box it fills where it has one ([west, south, east, north]), its name and kind, and its
 * address where it came with one. `fly`: the map goes to it (one found in search), where one picked on the map stays put.
 */
export type Place = { at: [number, number]; box?: [number, number, number, number]; name: string; kind?: string; address?: string; fly?: boolean };

// The page's CSP runs workers only from its own origin (apps/static-app.vite.ts), so MapLibre's comes with the bundle.
setWorkerUrl(workerUrl);
const archive = new PMTiles(new URL(TILES, location.href).href);
const protocol = new Protocol({ metadata: true });
protocol.add(archive);
addProtocol("pmtiles", protocol.tile);

/** The labels' language: the person's, where the basemap has names in it. */
const LANG = (() => {
  const want = navigator.language.split("-")[0];
  return language_script_pairs.some((pair) => pair.lang === want) ? want : "en";
})();
/** A frame that took longer than this while the map moved is logged: a dropped frame and more at 60 per second. */
const SLOW_FRAME_MS = 34;
/** How far the 3D button tilts the map. */
const TILT = 60;

/** `view`: where it was left, else the archive's whole area. `place`: the one picked, shown with a pin. `onPick`: a place pressed on the map. `onView`: where it looks once it stops. */
export default function MapView({ view, place, onPick, onView, onProblem }: { view?: View; place?: Place; onPick: (place: Place) => void; onView: (view: View) => void; onProblem: (text: string) => void }) {
  const node = useRef<HTMLDivElement>(null);
  const [map, setMap] = useState<MapLibre>();
  /** How far it is turned and tilted, for the compass. */
  const [turn, setTurn] = useState({ bearing: 0, pitch: 0 });
  /** Whether the person has moved the map: the credits show in full until then, and fold into a button after. */
  const [moved, setMoved] = useState(false);
  const dark = useDark();
  const narrow = useNarrow();
  const said = useRef({ onPick, onView, onProblem });
  said.current = { onPick, onView, onProblem };

  useEffect(() => {
    let made: MapLibre | undefined;
    let gone = false;
    void archive.getHeader().then(
      (header) => {
        if (gone) return;
        console.info(`[maps] tiles ${archive.source.getKey()}: z${header.minZoom}-${header.maxZoom} over [${[header.minLon, header.minLat, header.maxLon, header.maxLat].join(", ")}]`);
        made = new MapLibre({
          container: node.current!,
          style: style(dark, archive.source.getKey(), LANG),
          ...(view ?? { bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat] }),
          maxPitch: 75,
          attributionControl: false,
          hash: false,
        });
        drawBadges(made);
        made.once("load", () => {
          const [start] = performance.getEntriesByName("maps:start");
          console.info(`[maps] ready ${Math.round(performance.now() - (start?.startTime ?? 0))}ms after the page started`);
          performance.mark("maps:ready");
        });
        made.on("error", (e) => {
          const source = "sourceId" in e ? ` (${String(e.sourceId)})` : "";
          console.warn(`[maps] ${e.error.message}${source}`);
          // One tile that failed fills in on the next move; a basemap that can't be read at all is the person's to know.
          if (!made!.loaded() && "sourceId" in e && e.sourceId === "protomaps") said.current.onProblem("The map can't be loaded. Check your connection.");
        });
        const turned = () => setTurn({ bearing: made!.getBearing(), pitch: made!.getPitch() });
        made.on("rotate", turned);
        made.on("pitch", turned);
        turned();
        made.on("movestart", (e) => e.originalEvent && setMoved(true));
        made.on("click", "pois", (e) => {
          const poi = e.features?.[0];
          if (poi?.geometry.type !== "Point") return;
          const { kind, name } = poi.properties as { kind: string; name?: string };
          const named = (poi.properties[`name:${LANG}`] as string | undefined) ?? name;
          said.current.onPick({ at: poi.geometry.coordinates as [number, number], name: named ?? kindName(kind), kind });
        });
        made.on("mouseenter", "pois", () => (made!.getCanvas().style.cursor = "pointer"));
        made.on("mouseleave", "pois", () => (made!.getCanvas().style.cursor = ""));
        made.on("moveend", () => {
          const { lng, lat } = made!.getCenter();
          said.current.onView({ center: [lng, lat], zoom: made!.getZoom(), bearing: made!.getBearing(), pitch: made!.getPitch() });
        });
        watchFrames(made);
        setMap(made);
      },
      (e: unknown) => {
        console.error(`[maps] can't read the tiles at ${TILES}`, e);
        said.current.onProblem("The map can't be loaded. Check your connection.");
      },
    );
    return () => {
      gone = true;
      made?.remove();
    };
    // The view and the theme are where the map starts; it moves itself after, and the effect below repaints it.
  }, []);

  // A theme changes only the colors: MapLibre keeps the tiles it has. The map starts in the theme it was made in.
  const painted = useRef(dark);
  useEffect(() => {
    if (!map || painted.current === dark) return;
    painted.current = dark;
    map.setStyle(style(dark, archive.source.getKey(), LANG), { diff: true });
  }, [map, dark]);

  useEffect(() => {
    if (!map || !place) return;
    const pin = new Marker({ element: Object.assign(document.createElement("span"), { className: "map-pin" }) }).setLngLat(place.at).addTo(map);
    if (place.fly && place.box) map.fitBounds(place.box, { padding: 80, maxZoom: 17 });
    else if (place.fly) map.flyTo({ center: place.at, zoom: Math.max(map.getZoom(), 16) });
    return () => void pin.remove();
  }, [map, place]);

  return (
    <>
      <div className="map">
        <div ref={node} />
      </div>
      {map && (
        <div className={cx("map-controls", place && "is-beside")}>
          <Fold open={turn.bearing !== 0}>
            <GlassGroup frosted>
              <IconButton icon={CompassIcon} label="North up" side="left" style={{ rotate: `${-turn.bearing}deg` }} onClick={() => map.easeTo({ bearing: 0 })} />
            </GlassGroup>
          </Fold>
          <GlassGroup frosted>
            {turn.pitch > 0 ? (
              <IconButton icon={MapsIcon} swap label="Flat map" side="left" onClick={() => map.easeTo({ pitch: 0 })} />
            ) : (
              <IconButton icon={ThreeDViewIcon} swap label="3D map" side="left" onClick={() => map.easeTo({ pitch: TILT })} />
            )}
          </GlassGroup>
          <GlassGroup frosted>
            <IconButton icon={Add01Icon} label="Zoom in" side="left" onClick={() => map.zoomIn()} />
            <IconButton icon={MinusSignIcon} label="Zoom out" side="left" onClick={() => map.zoomOut()} />
          </GlassGroup>
          {moved && (
            <GlassGroup frosted>
              <Pop label="Map data" side="left" align="end" trigger={<IconButton icon={InformationCircleIcon} label="Map data" side="left" />}>
                <Credits />
              </Pop>
            </GlassGroup>
          )}
        </div>
      )}
      {!moved && !(place && narrow) && (
        <div className="map-credits">
          <Credits />
        </div>
      )}
    </>
  );
}

/** Logs a frame that took too long while the map moved, once a second at most, with where the map was: its zoom and tilt. */
function watchFrames(map: MapLibre) {
  let last = 0;
  let logged = 0;
  map.on("movestart", () => (last = 0));
  map.on("render", () => {
    const now = performance.now();
    const took = now - last;
    if (last && map.isMoving() && took > SLOW_FRAME_MS && now - logged > 1000) {
      logged = now;
      console.info(`[maps] slow frame ${Math.round(took)}ms at z${map.getZoom().toFixed(1)}, pitch ${Math.round(map.getPitch())}`);
    }
    last = now;
  });
}
