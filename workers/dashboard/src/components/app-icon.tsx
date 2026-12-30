import { firstLetter } from "alto-ui/first-letter";
import { useState } from "react";
import { firstPartyDids, newApp } from "../../app-moves";
import { usePictureOf } from "./icon-set";
import { iconTile, monogramTile } from "./looks";

/** Hues that read well as tiles in both themes (no olive or mustard). */
const MONOGRAM_HUES = [255, 285, 320, 25, 50, 165, 145, 220];

/** A stable monogram hue for an app key. */
function keyHue(key: string): number {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return MONOGRAM_HUES[h % MONOGRAM_HUES.length];
}

/** The icon of one of Alto's own apps, by its DID, where the app isn't on this device: a file of one names no icon. */
const ownIcon = (did: string) => {
  const app = newApp(firstPartyDids(did)[0]!);
  return app && `/apps/${app}/icon.svg`;
};

export function AppIcon({
  name,
  icon: given,
  appKey,
}: {
  name: string;
  icon?: string;
  appKey: string;
}) {
  const icon = usePictureOf()(appKey, given ?? ownIcon(appKey));
  const [small, setSmall] = useState(false);
  const [broken, setBroken] = useState(false);

  if (!icon || broken) {
    return (
      <span
        className={`${iconTile} ${monogramTile}`}
        style={{ "--hue": keyHue(appKey) } as React.CSSProperties}
        aria-hidden
      >
        {firstLetter(name)}
      </span>
    );
  }
  return (
    <span className={`${iconTile}${small ? " small [&.small_img]:w-1/2 [&.small_img]:h-1/2 [&.small_img]:object-contain [&.small_img]:[image-rendering:auto]" : ""}`} aria-hidden>
      <img
        src={icon}
        alt=""
        draggable={false}
        onLoad={(e) => {
          const img = e.currentTarget;
          // Favicons are often 16–32 px; show them centred, not stretched. Never an SVG, which is drawn at any size and
          // whose natural width an iPhone gives as small or none (the dock's Trash came out half its size there).
          if (!/^data:image\/svg|\.svg(?:[?#]|$)/.test(icon) && img.naturalWidth > 0 && img.naturalWidth < 64) setSmall(true);
        }}
        onError={() => setBroken(true)}
      />
    </span>
  );
}

/** An app's icon blurred by `className` into a glow behind what it is of: a hint of its colors, never as strong as the icon. */
export function AppGlow({ app, className }: { app: { key: string; icon?: string }; className: string }) {
  const picture = usePictureOf()(app.key, app.icon);
  return picture ? <img className={`${className} opacity-15`} src={picture} alt="" draggable={false} /> : null;
}
