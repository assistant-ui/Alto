// Finding a place by name: Photon (sources.ts) over OpenStreetMap, as the person types, near where the map looks first.
// ui-sdk's async options wait for a pause in typing and drop an answer a newer search has replaced, so the public
// server gets one request a pause, as its fair use asks.
import { Search01Icon } from "@hugeicons/core-free-icons";
import { useAsyncOptions } from "@ui-sdk/react/async-options";
import { Autocomplete } from "alto-ui/kit";
import { useEffect, useRef, useState } from "react";
import type { Place } from "./map";
import { addressOf } from "./address";
import { SEARCH } from "./sources";

/** What Photon answers for each place (GeoJSON), the parts this page reads. */
type Found = {
  geometry: { coordinates: [number, number] };
  properties: { osm_type: string; osm_id: number; osm_value?: string; name?: string; street?: string; housenumber?: string; postcode?: string; city?: string; state?: string; country?: string; extent?: [number, number, number, number] };
};
type Suggestion = { value: string; label: string; end: string; place: Place };

/** How many places a search shows. */
const LIMIT = 6;

/** `near`: where the map looks now, which places nearby come first for. */
export function Search({ near, onPlace, onProblem }: { near: () => { lng: number; lat: number; zoom: number } | undefined; onPlace: (place: Place | undefined) => void; onProblem: (text: string) => void }) {
  const { query, setQuery, items, status, error } = useAsyncOptions<Suggestion>(
    async (words, { signal }) => {
      const url = new URL(SEARCH);
      url.search = new URLSearchParams({ q: words, limit: String(LIMIT), ...(["de", "en", "fr", "it"].includes(navigator.language.slice(0, 2)) && { lang: navigator.language.slice(0, 2) }) }).toString();
      const at = near();
      if (at) for (const [key, value] of Object.entries({ lat: at.lat.toFixed(4), lon: at.lng.toFixed(4), zoom: String(Math.round(at.zoom)) })) url.searchParams.set(key, value);
      const started = performance.now();
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`Photon answered ${res.status}`);
      const { features } = (await res.json()) as { features: Found[] };
      console.info(`[maps] search returned ${features.length} places in ${Math.round(performance.now() - started)}ms`);
      // Photon can answer one OpenStreetMap element twice.
      return [...new Map(features.map(suggestion).map((place) => [place.value, place])).values()];
    },
    { debounce: 300, minLength: 2 },
  );
  // The field's words: a choice puts its name there, which the query doesn't search for.
  const [words, setWords] = useState(query);
  // Each failure once, as it happens: the field stays as it was, so typing again searches again.
  const told = useRef<unknown>(undefined);
  useEffect(() => {
    if (status !== "error" || told.current === error) return;
    told.current = error;
    console.warn("[maps] search failed", error);
    onProblem("Search isn't answering. Try again in a moment.");
  }, [status, error, onProblem]);

  return (
    <div className="search">
      <Autocomplete
        label="Search"
        icon={Search01Icon}
        placeholder="Search places"
        clear
        found
        loading={status === "loading"}
        value={words}
        options={items}
        onChange={(to, reason) => {
          setWords(to);
          setQuery(to, { reason });
          if (!to) onPlace(undefined);
        }}
        onPick={(value) => onPlace(items.find((item) => item.value === value)?.place)}
      />
    </div>
  );
}

/** A place as the list shows it: its name, and where it is in a few words. */
function suggestion({ geometry, properties: p }: Found): Suggestion {
  const street = p.street && [p.housenumber, p.street].filter(Boolean).join(" ");
  const label = p.name ?? street ?? p.city ?? p.country ?? "Unnamed place";
  const end = [p.name && street, p.city ?? p.state, p.country].filter((part) => part && part !== label).slice(0, 2).join(", ");
  // Photon's extent is [west, north, east, south].
  const box = p.extent && ([p.extent[0], p.extent[3], p.extent[2], p.extent[1]] as Place["box"]);
  return { value: `${p.osm_type}${p.osm_id}`, label, end, place: { at: geometry.coordinates, name: label, kind: p.osm_value, address: addressOf(p), fly: true, ...(box && { box }) } };
}
