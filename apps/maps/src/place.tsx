// The place picked, on the map or in search: its name, what it is and where, in the kit's panel beside the map (a sheet on
// a phone). A place picked on the map comes with no address, so it asks Photon for the nearest one, once, as it opens.
import { Panel, Skeleton, SkeletonReveal, useNarrow } from "alto-ui/kit";
import { useEffect, useState } from "react";
import type { Place } from "./map";
import { addressOf } from "./address";
import { CREDITS, REVERSE } from "./sources";

/** What Photon's reverse lookup answers, the parts this panel reads. */
type Near = { features: { properties: { street?: string; housenumber?: string; city?: string; postcode?: string } }[] };

/** "fast_food" as people say it: "Fast food". */
export const kindName = (kind: string) => (kind.charAt(0).toUpperCase() + kind.slice(1)).replaceAll("_", " ");

export function PlacePanel({ place, onClose }: { place: Place; onClose: () => void }) {
  const narrow = useNarrow();
  const [found, setFound] = useState<{ of: Place; address: string }>();
  const address = place.address ?? (found?.of === place ? found.address : undefined);

  useEffect(() => {
    if (place.address !== undefined) return;
    const asked = new AbortController();
    const url = new URL(REVERSE);
    url.search = new URLSearchParams({ lon: String(place.at[0]), lat: String(place.at[1]), limit: "1" }).toString();
    const started = performance.now();
    fetch(url, { signal: asked.signal })
      .then((res) => (res.ok ? (res.json() as Promise<Near>) : Promise.reject(new Error(`Photon answered ${res.status}`))))
      .then(({ features: [near] }) => {
        console.info(`[maps] address in ${Math.round(performance.now() - started)}ms: ${near ? "found" : "none"}`);
        setFound({ of: place, address: near ? addressOf(near.properties) : "" });
      })
      .catch((e: unknown) => {
        if (asked.signal.aborted) return;
        console.warn("[maps] address lookup failed", e);
        setFound({ of: place, address: "" });
      });
    return () => asked.abort();
  }, [place]);

  return (
    <Panel name={place.name} about={place.kind && kindName(place.kind)} of={`${place.at}`} onClose={onClose}>
      <div className="place">
        {place.address !== "" && (
          <SkeletonReveal loading={address === undefined} skeleton={<Skeleton width="70%" height={14} radius={4} />}>
            <p>{address || "No address nearby"}</p>
          </SkeletonReveal>
        )}
        <p className="place-at">{place.at.map((n) => n.toFixed(5)).reverse().join(", ")}</p>
        {narrow && <Credits />}
      </div>
    </Panel>
  );
}

/** Who the map's data is from, as each asks to be named. In full until the map is moved, as OpenStreetMap asks of a map that folds them away. */
export const Credits = () => (
  <p className="credits">
    <span>Maps sends your search text, map center and points you tap to photon.komoot.io.</span>
    {CREDITS.map((credit) => (
      <a key={credit.name} href={credit.href}>
        © {credit.name}
      </a>
    ))}
  </p>
);
