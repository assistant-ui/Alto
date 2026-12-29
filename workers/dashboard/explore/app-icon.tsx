// An app's icon on the explore page: the store's icon for it (./store-apps.ts), or, for an app with none, its first
// letter on a plain tile.

/** `size`: its width and height in pixels. It says nothing to a screen reader: the app's name is beside it. */
export function AppIcon({ name, icon, size = 40 }: { name: string; icon?: string; size?: number }) {
  return icon ? (
    <img className="ex-appicon" src={icon} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span className="ex-appicon ex-appicon-letter" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
