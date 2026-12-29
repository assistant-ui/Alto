import { useRef } from "react";
import { isIos } from "../lib/pwa";
import { Dialog, dialogActions } from "./dialog";
import { FileInput } from "./file-input";
import { sheetLook } from "./looks";

const KINDS = {
  app: { heading: "Add an app file", accept: [".wbn"], prompt: "Drag and drop an app file here", hint: "A .wbn file" },
  /** Developer's "Zip file…": an app's files, which become a draft. */
  zip: { heading: "Add a zip file", accept: [".zip"], prompt: "Drag and drop a zip file here", hint: "A .zip of an app's files: it becomes a draft" },
};

/**
 * Add's "App file…": a place to drop a .wbn, or pick one (or another `kind` of file). iOS greys out files
 * whose type it doesn't know when `accept` lists custom extensions, so there it takes any file and the caller checks
 * it (installFromFile, zipToDraft).
 */
export default function AppFileDialog({ onClose, onFile, kind: which = "app" }: { onClose: () => void; onFile: (file: File) => void; kind?: keyof typeof KINDS }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const kind = KINDS[which];
  return (
    // Sheets: confirm, Create app and Open by URL (home-sheets.tsx).
    <Dialog ref={dialog} className={sheetLook} dismissOnBackdrop onClose={onClose} heading={kind.heading}>
      <FileInput
        accept={isIos() ? undefined : kind.accept}
        prompt={kind.prompt}
        hint={kind.hint}
        onFile={(file) => {
          onFile(file);
          dialog.current?.close();
        }}
      />
      <div className={dialogActions}>
        <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
          Cancel
        </button>
      </div>
    </Dialog>
  );
}
