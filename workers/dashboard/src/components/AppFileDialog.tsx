import { useRef } from "react";
import { isIos } from "../lib/pwa";
import { Dialog } from "./Dialog";
import { FileInput } from "./FileInput";

/**
 * Add's "App file…": a place to drop a .wbn or .swbn, or pick one. iOS greys out files whose type it doesn't know when
 * `accept` lists custom extensions, so there it takes any file and installFromFile checks the extension.
 */
export default function AppFileDialog({ onClose, onFile }: { onClose: () => void; onFile: (file: File) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <Dialog ref={dialog} className="sheet" dismissOnBackdrop onClose={onClose} heading="Add an app file">
      <FileInput
        accept={isIos() ? undefined : [".swbn", ".wbn"]}
        prompt="Drag and drop an app file here"
        hint="A .wbn or .swbn file"
        onFile={(file) => {
          onFile(file);
          dialog.current?.close();
        }}
      />
      <div className="dialog-actions">
        <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
