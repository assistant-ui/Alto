import { useRef } from "react";
import { isIos } from "../lib/pwa";
import { Dialog } from "./Dialog";
import { FileInput } from "./FileInput";

const KINDS = {
  app: { heading: "Add an app file", accept: [".swbn", ".wbn"], prompt: "Drag and drop an app file here", hint: "A .wbn or .swbn file" },
  /** Developer's "Zip file…": an app's files, which become a draft. */
  zip: { heading: "Add a zip file", accept: [".zip"], prompt: "Drag and drop a zip file here", hint: "A .zip of an app's files: it becomes a draft" },
};

/**
 * Add's "App file…": a place to drop a .wbn or .swbn, or pick one (or another `kind` of file). iOS greys out files
 * whose type it doesn't know when `accept` lists custom extensions, so there it takes any file and the caller checks
 * it (installFromFile, zipToDraft).
 */
export default function AppFileDialog({ onClose, onFile, kind: which = "app" }: { onClose: () => void; onFile: (file: File) => void; kind?: keyof typeof KINDS }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const kind = KINDS[which];
  return (
    <Dialog ref={dialog} className="sheet" dismissOnBackdrop onClose={onClose} heading={kind.heading}>
      <FileInput
        accept={isIos() ? undefined : kind.accept}
        prompt={kind.prompt}
        hint={kind.hint}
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
