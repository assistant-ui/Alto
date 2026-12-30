// An app's icon on the explore page: the store's icon for it, or, for an app with none, its first
// letter on a plain tile.
import { firstLetter } from "alto-ui/first-letter";
import { createContext, useContext } from "react";

/** An app's picture in Alto's own set of icons: the shell's page gives it, and by itself each app has its logo. */
export const PictureOf = createContext<(did: string, icon?: string) => string | undefined>((_, icon) => icon);

/** `did`: the app's, for its picture in Alto's own set of icons. `size`: its width and height in pixels. It says nothing to a screen reader: the app's name is beside it. */
export function AppIcon({ did, name, icon: given, size = 40 }: { did?: string; name: string; icon?: string; size?: number }) {
  const picture = useContext(PictureOf);
  const icon = did ? picture(did, given) : given;
  return icon ? (
    <img className="ex-appicon" src={icon} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span className="ex-appicon ex-appicon-letter" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden>
      {firstLetter(name)}
    </span>
  );
}
