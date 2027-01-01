// How Alto draws its own apps: in one set in color (./color-icons), everywhere, which loads as Alto starts. The sidebar has
// a choice for its files, under File icons in its menu and kept on this device: the same set, or "line", each kind in a
// gray line.
import { useSyncExternalStore } from "react";

export type Icons = "line" | "color";
interface IconSet {
  /** The sidebar's files'. */
  icons: Icons;
  /** The set in color, once it is here. */
  color?: typeof import("./color-icons");
  /** It did not load: apps have their own logos, and the sidebar's files their lines. */
  failed?: boolean;
}

const KEY = "alto:icons";
const kept = (): Icons => {
  try {
    return localStorage.getItem(KEY) === "color" ? "color" : "line";
  } catch {
    return "line";
  }
};
let now: IconSet = { icons: typeof localStorage === "undefined" ? "line" : kept() };
const listeners = new Set<() => void>();
function change(next: Partial<IconSet>) {
  now = { ...now, ...next };
  for (const tell of listeners) tell();
}

/** Loads the set in color: once it is here, or failed to come. */
async function load() {
  try {
    const color = await import("./color-icons");
    await color.ready;
    change({ color, failed: false });
  } catch {
    change({ failed: true });
  }
}
let loaded = load();
/** Once the set is here, or failed to come. */
export const iconsIn = (): Promise<void> => loaded;
/** Color is picked: a set that did not load is asked for again. Until it is here, what stood in for it stays. */
const retry = () => {
  if (now.failed && now.icons === "color") loaded = load();
};
// Picked in another window of Alto.
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== KEY) return;
    change({ icons: kept() });
    retry();
  });

export function pickIcons(icons: Icons) {
  try {
    localStorage.setItem(KEY, icons);
  } catch {
    // For this visit only.
  }
  change({ icons });
  retry();
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
export const useIconSet = () => useSyncExternalStore(subscribe, () => now, () => now);

/** In an icon's place until the set is here, so none shows as one and then as another. */
const NOTHING = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
/** What gives an app's picture in the set, by its key or its DID: `given`, its own logo, if the set has none of it. */
type PictureOf = (key: string, given?: string) => string | undefined;
const pictures = ({ color, failed }: IconSet): PictureOf => (key, given) => (failed ? given : color ? (color.appPicture(key) ?? given) : NOTHING);
export const usePictureOf = (): PictureOf => pictures(useIconSet());
/** The same once the set is here, for what an app draws by itself, as Library does: it lists afresh whenever the person comes back to it. */
export const pictureOf = async (): Promise<PictureOf> => (await loaded, pictures(now));
