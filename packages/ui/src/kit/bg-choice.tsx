// The wallpapers to pick one from, each a small picture of itself, for a Pop: a page's cover (Pages), a note's picture (Baseline).
import { BACKGROUNDS, bgColors, bgGradient } from "./bg-colors";
import { Tip } from "./overlays/tip";
import { useDark } from "./theme";

/** `value`: the one that is on now, by name. */
export function BgChoice({ label, value, onPick }: { label: string; value?: string; onPick: (name: string) => void }) {
  const dark = useDark();
  return (
    <div className="bg-choice" role="group" aria-label={label}>
      {Object.keys(BACKGROUNDS).map((name) => (
        <Tip key={name} label={name[0]!.toUpperCase() + name.slice(1)}>
          <button type="button" aria-label={name} aria-pressed={name === value} style={{ background: bgGradient(bgColors(name, dark)) }} onClick={() => onPick(name)} />
        </Tip>
      ))}
    </div>
  );
}
