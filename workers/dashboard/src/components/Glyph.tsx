// What a thing is, said by its picture, as Browse says it (apps/browse/src/pane.tsx Glyph): a location's drive, a
// folder in the color and with the icon the person gave it, an app's own icon, and for a file the icon of its kind.
// The pictures are the ones Browse draws (alto-ui/folder, alto-ui/file-icon), so a thing looks the same in the
// sidebar, in Library and in Browse.
import { CloudIcon, LaptopIcon, ServerStack01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { drivePicture, folderPicture, type FolderLook } from "alto-ui/folder";
import { fileIcon } from "alto-ui/file-icon";
import { CLOUD } from "../lib/live-workers/model";
import { DEVICE } from "../lib/files";

const touch = typeof matchMedia === "function" && matchMedia("(hover: none)").matches;
const picture = (src: string, size: number) => <img className="flex-none object-contain" src={src} alt="" width={size} height={size} draggable={false} />;

/** A host's icon: the device in the person's hands, the cloud, or a computer of someone's. */
const hostIcon = (host: string) => (host === DEVICE ? (touch ? SmartPhone01Icon : LaptopIcon) : host === CLOUD ? CloudIcon : ServerStack01Icon);

/** A host as that icon alone, in its text's color, where its drive (HostGlyph) would be too much: a file's card, a row. */
export const HostIcon = ({ host, size = 16 }: { host: string; size?: number }) => <HugeiconsIcon icon={hostIcon(host)} size={size} aria-hidden />;

/** A host: a drive with its icon. Too small a one has no room for the icon. */
export const HostGlyph = ({ host, size }: { host: string; size: number }) => picture(drivePicture(size < 32 ? undefined : hostIcon(host)), size);

/** A folder: too small a one keeps its color and leaves its icon out. */
export const FolderGlyph = ({ look, size }: { look?: FolderLook; size: number }) => picture(folderPicture(size < 32 ? { color: look?.color } : look), size);

/**
 * A file: the icon of its kind (alto-ui/file-icon), in the color of the words beside it. From 32px on it is on a tile,
 * as an app's icon is one, so a row of things lines up: the page's own ground inside a fine edge, as Home has a file.
 */
export function FileGlyph({ app, size }: { app: { bundleId: string; extension?: string }; size: number }) {
  const icon = fileIcon({ did: app.bundleId, ext: app.extension });
  if (size < 32) return <HugeiconsIcon className="flex-none" icon={icon} size={size} aria-hidden />;
  return (
    <span className="flex-none grid place-items-center rounded-[22%] bg-popover text-ink-secondary [box-shadow:inset_0_0_0_1px_var(--tile-edge)]" style={{ width: size, height: size }} aria-hidden>
      <HugeiconsIcon icon={icon} size={Math.round(size * 0.5)} />
    </span>
  );
}
