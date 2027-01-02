// A note on the wall: a small picture if it has one, and its words, written right where they are read.
import { Cancel01Icon, Delete02Icon, DragDropVerticalIcon, Image01Icon, Upload01Icon, UserIcon } from "@hugeicons/core-free-icons";
import { ago } from "alto-ui/ago";
import { pictureOf } from "alto-ui/attach";
import { Avatar, Icon, IconButton, pastedFiles, Pop, Tip, TooLong } from "alto-ui/kit";
import { BgChoice } from "alto-ui/kit/bg-choice";
import { BACKGROUNDS, bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import { AltoLogo } from "alto-ui/kit/logos";
import { useDark } from "alto-ui/kit/theme";
import { useSharedDraft, type Kept } from "alto-ui/shared-draft";
import { useMinute } from "alto-ui/use-minute";
import type { UnsavedWords } from "../../shared/use-unsaved";
import { useEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import type { State } from "../backend/src/host";
import { MAX_CHARS } from "../shared/limits";
import type { useMoves } from "./moves";

export type Note = State["notes"][number];

/** A picture of the person's, or one of Alto's wallpapers by its name. */
export type Pick = File | string;
/** A picture as a note keeps it: small, as it is shown small. */
export const small = async (pick: Pick) => (typeof pick === "string" ? pick : pictureOf(pick, { side: 800, asIs: 100_000, most: 180_000 }));
/** The files somebody pasted or dropped, if any: the browser then does nothing with them itself. */
export function filesOf(e: ClipboardEvent | DragEvent): File[] {
  // Words copied with a picture of them go in a text box: beside the notes they have nowhere to go.
  const files = !("clipboardData" in e) ? [...e.dataTransfer.files] : e.target instanceof HTMLTextAreaElement ? pastedFiles(e) : [...e.clipboardData.files];
  if (files.length) (e.preventDefault(), e.stopPropagation());
  return files;
}
/** Asks for pictures from the person's computer or phone. */
function choose(then: (files: File[]) => void, multiple = false) {
  const input = Object.assign(document.createElement("input"), { type: "file", accept: "image/png,image/jpeg,image/gif,image/webp", multiple });
  input.onchange = () => then([...input.files!]);
  input.click();
}

/** The button for a picture, and what it opens: Alto's wallpapers to pick from, or one of the person's own. */
export function PictureButton({ label, multiple, onPick }: { label: string; multiple?: boolean; onPick: (picks: Pick[]) => void }) {
  return (
    <Pop
      label="Pictures"
      tip={label}
      trigger={
        <button type="button" className="ib" aria-label={label}>
          <Icon name={Image01Icon} />
        </button>
      }
    >
      {(close) => (
        <>
          <BgChoice label="Pictures" onPick={(name) => (close(), onPick([name]))} />
          <div className="upload">
            <button type="button" className="mi" onClick={() => (close(), choose(onPick, multiple))}>
              <Icon name={Upload01Icon} />
              <span className="mi-text">Upload</span>
            </button>
          </div>
        </>
      )}
    </Pop>
  );
}

/** Who added a note. */
type Writer = { name?: string; image?: string; agent: boolean; me: boolean };

/** Their face, or Alto's for an agent of theirs, whose name says whose it is. */
function Face({ by: { name, image, agent, me } }: { by: Writer }) {
  const label = agent ? (name ? `${name}'s agent` : me ? "Your agent" : "Someone's agent") : me ? "You" : (name ?? "Someone");
  return (
    <Tip label={label}>
      <span className="by" role="img" aria-label={`Added by ${label === "You" ? "you" : label}`}>
        {agent ? <Icon name={AltoLogo} size={18} /> : <Avatar name={name} image={image} icon={name || image ? undefined : UserIcon} size={18} />}
      </span>
    </Tip>
  );
}

type Does = {
  by?: Writer;
  /** The assistant wrote it, or in it, and the person hasn't seen to that. */
  flagged?: boolean;
  canEdit: boolean;
  onChange: (text: string, from: string) => Promise<Kept>;
  /** Puts a picture on it, or takes it off. */
  /** `more`: others came with it, which one note has no place for. */
  onPicture: (pick: Pick | null, more?: boolean) => void;
  onLook: () => Promise<string>;
  onRemove: () => void;
  moves: ReturnType<typeof useMoves>;
  unsaved: UnsavedWords;
};

export function NoteCard({ note, by, flagged, canEdit, onChange, onPicture, onLook, onRemove, moves, unsaved }: { note: Note } & Does) {
  useMinute();
  const keeps = useMemo(() => (canEdit ? unsaved.of(note.id) : undefined), [canEdit, unsaved, note.id]);
  const draft = useSharedDraft(note.text, onChange, { required: !note.picture, unsaved: keeps });
  const give = (e: ClipboardEvent | DragEvent) => {
    if (!canEdit) return;
    const [file, ...others] = filesOf(e);
    if (file) onPicture(file, others.length > 0);
  };
  return (
    <li className="note" data-id={note.id} data-flagged={flagged || undefined} data-held={moves.held === note.id || undefined} style={{ order: moves.order(note.id) }} onPaste={give} onDrop={give}>
      {note.picture && (
        <div className="note-picture">
          <Picture key={note.picture} onLook={onLook} />
          {canEdit && <IconButton icon={Cancel01Icon} label="Take the picture off" onClick={() => onPicture(null)} />}
        </div>
      )}
      <textarea
        aria-label="Note"
        aria-description={flagged ? "Changed by the assistant" : undefined}
        placeholder={canEdit ? "Say something about it" : undefined}
        readOnly={!canEdit}
        {...draft}
      />
      <TooLong length={[...draft.value.trim()].length} most={MAX_CHARS} to="save it" />
      <footer>
        {by && <Face by={by} />}
        <time dateTime={new Date(note.at).toISOString()}>{ago(note.at)}</time>
        {canEdit && (
          <span>
            <IconButton icon={DragDropVerticalIcon} label="Drag to move" className="handle" onPointerDown={(e) => moves.onPointerDown(e, note.id)} onKeyDown={(e) => moves.onKeyDown(e, note.id)} />
            <PictureButton label={note.picture ? "Change the picture" : "Add a picture"} onPick={([pick]) => pick && onPicture(pick)} />
            <IconButton icon={Delete02Icon} label="Remove" className="is-danger" onClick={onRemove} />
          </span>
        )}
      </footer>
    </li>
  );
}

/** A note's picture, which comes after the notes, so that a wall of them opens at once. */
function Picture({ onLook }: { onLook: () => Promise<string> }) {
  const [src, setSrc] = useState<string>();
  const dark = useDark();
  const look = useRef(onLook);
  look.current = onLook;
  useEffect(() => {
    let gone = false;
    look.current().then(
      (data) => !gone && setSrc(data),
      () => {},
    );
    return () => void (gone = true);
  }, []);
  if (src && Object.hasOwn(BACKGROUNDS, src)) return <div aria-hidden style={{ background: bgGradient(bgColors(src, dark)) }} />;
  return src ? <img src={src} alt="" draggable={false} /> : null;
}
