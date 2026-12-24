// What a thing is, said by its picture, as Browse says it (apps/browse/src/pane.tsx Glyph): a location's drive, a
// folder in the color and with the icon the person gave it, an app's own icon, and for a file a page with its app's icon
// on the corner. The pictures are the ones Browse draws (alto-ui/folder, alto-ui/sheet), so a thing looks the same in
// the sidebar, in Library and in Browse.
import { CloudIcon, LaptopIcon, ServerStack01Icon, SmartPhone01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { drivePicture, folderPicture, type FolderLook } from "alto-ui/folder";
import { sheetPicture } from "alto-ui/sheet";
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

/** A file: a page, white in dark too, and its app's icon over the corner (its first letter when it has none). */
export function FileGlyph({ app, size }: { app: { bundleId: string; name: string; icon?: string; extension?: string }; size: number }) {
  const small = size < 32;
  const corner = Math.round(size * (small ? 0.58 : 0.53));
  return (
    <span className="relative flex-none grid" style={{ width: size, height: size }} aria-hidden>
      {picture(sheetPicture({ did: app.bundleId, ext: app.extension }, small), size)}
      {app.icon ? (
        <img className="absolute right-0 bottom-0 object-contain" src={app.icon} alt="" width={corner} height={corner} draggable={false} />
      ) : (
        <span className="absolute right-0 bottom-0 grid place-items-center bg-[#6b7280] text-white font-medium leading-none" style={{ width: corner, height: corner, fontSize: Math.max(8, Math.round(corner * 0.6)), borderRadius: Math.round(corner * 0.26) }}>
          {[...app.name][0]?.toUpperCase()}
        </span>
      )}
    </span>
  );
}
