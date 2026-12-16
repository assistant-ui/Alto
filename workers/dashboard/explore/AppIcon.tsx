// An app's icon on the explore page: its own drawing from icons/, by the app's name in the catalog in lower case with
// dashes ("PR Summaries" is icons/pr-summaries.svg). An app with no drawing gets its first letter on a plain tile.
const ICONS = import.meta.glob<string>("./icons/*.svg", { eager: true, import: "default" });

/** `size`: its width and height in pixels. It says nothing to a screen reader: the app's name is beside it. */
export function AppIcon({ name, size = 40 }: { name: string; size?: number }) {
  const src = ICONS[`./icons/${name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.svg`];
  return src ? (
    <img className="ex-appicon" src={src} alt="" width={size} height={size} draggable={false} />
  ) : (
    <span className="ex-appicon ex-appicon-letter" style={{ width: size, height: size, fontSize: size * 0.45 }} aria-hidden>
      {name.charAt(0).toUpperCase()}
    </span>
  );
}
