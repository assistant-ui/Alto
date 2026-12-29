// How a folder looks (alto-ui/folder): its color, and an icon on it or none, chosen under a picture of it.
import { UnavailableIcon } from "@hugeicons/core-free-icons";
import { useId, type ReactNode } from "react";
import { FOLDER_COLORS, FOLDER_ICONS, folderPicture, type FolderLook } from "../folder";
import { radioKeys } from "../keys";
import { Icon } from "./icons";
import { Tip } from "./overlays/tip";
import "./folder-look.css";

const ICONS = [{ value: "", label: "No icon", icon: UnavailableIcon }, ...FOLDER_ICONS];

/** One of a few, each shown as what it is. A look not known here has none of them chosen. */
function Choose<T extends { value: string; label: string }>({ label, className, value, options, onChange, children }: { label: string; className: string; value: string; options: readonly T[]; onChange: (value: string) => void; children: (option: T) => ReactNode }) {
  const id = useId();
  const stop = Math.max(0, options.findIndex((o) => o.value === value));
  return (
    <div className="look-named">
      <span id={id}>{label}</span>
      <div className={className} role="radiogroup" aria-labelledby={id} onKeyDown={(e) => radioKeys(e, (i) => onChange(options[i]!.value))}>
        {options.map((o, i) => (
          <Tip key={o.value} label={o.label}>
            <button type="button" role="radio" tabIndex={i === stop ? 0 : -1} aria-checked={o.value === value} aria-label={o.label} onClick={() => onChange(o.value)}>
              {children(o)}
            </button>
          </Tip>
        ))}
      </div>
    </div>
  );
}

export const LookPicture = ({ look }: { look: FolderLook }) => <img className="look-picture" src={folderPicture(look)} alt="" width={88} height={88} draggable={false} />;

export function LookFields({ look, onChange }: { look: FolderLook; onChange: (look: FolderLook) => void }) {
  return (
    <>
      <Choose label="Color" className="look-colors" value={look.color ?? ""} options={FOLDER_COLORS} onChange={(color) => onChange({ ...look, color })}>
        {(c) => <span style={{ background: c.tones[3] }} />}
      </Choose>
      <Choose label="Icon" className="look-icons" value={look.icon ?? ""} options={ICONS} onChange={(icon) => onChange({ ...look, icon })}>
        {(i) => <Icon name={i.icon} size={18} />}
      </Choose>
    </>
  );
}
