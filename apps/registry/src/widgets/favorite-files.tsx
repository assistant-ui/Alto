// For the Library app (apps/browse). `picture` is the file's own, as Library shows it.
import { useRef, useState, type CSSProperties } from "react";
import { bgColors, bgGradient } from "alto-ui/kit/bg-colors";
import blossom from "../../../kit/src/examples/flowers/blossom.jpg";
import "./widget.css";
import "./favorite-files.css";

/** `picture`: how it looks. Without one it is drawn by its `kind`. `about`: what is under its name. */
export type StarredFile = { id: string; title: string; kind: "page" | "slides" | "board" | "sound" | "picture"; about?: string; picture?: string };
const SAMPLE: StarredFile[] = [
  { id: "1", title: "Weekend away", kind: "page", about: "Page, edited today" },
  { id: "2", title: "Blossom", kind: "picture", about: "Picture, from Sunday", picture: blossom },
  { id: "3", title: "A house by the lighthouse", kind: "slides", about: "Slides, 9 of them" },
  { id: "4", title: "Kitchen plan", kind: "board", about: "Board, with Ana" },
];
const LOOKS = { slides: "mauve", sound: "mist" } as const;

function Look({ file }: { file: StarredFile }) {
  if (file.picture) return <img src={file.picture} alt="" draggable={false} />;
  if (file.kind === "slides" || file.kind === "sound") return <b style={{ background: bgGradient(bgColors(LOOKS[file.kind])) }}>{file.title}</b>;
  if (file.kind === "board")
    return (
      <span data-board>
        <i />
        <i />
        <i />
      </span>
    );
  return (
    <span data-page>
      <em>{file.title}</em>
      <i />
      <i />
      <i />
      <i />
    </span>
  );
}

export default function FavoriteFiles({ title = "Favorites", files = SAMPLE, onOpen }: { title?: string; files?: StarredFile[]; onOpen?: (file: StarredFile) => void }) {
  const [up, setUp] = useState<string>();
  /** Whether the press that a click ends pulled the file up. */
  const pulled = useRef(false);
  const shown = files.slice(0, 5);
  const one = shown.find((file) => file.id === up);
  return (
    <div className="widget favorite-files" onPointerLeave={(e) => e.pointerType === "mouse" && setUp(undefined)}>
      <div className="favorite-files-back" aria-hidden />
      <div className="favorite-files-in">
        {shown.map((file, i) => (
          <button
            key={file.id}
            type="button"
            aria-label={file.title}
            data-up={up === file.id || undefined}
            style={{ "--from": i - (shown.length - 1) / 2 } as CSSProperties}
            onPointerEnter={(e) => e.pointerType === "mouse" && setUp(file.id)}
            onFocus={() => setUp(file.id)}
            // A finger pulls it up first, then opens it.
            onPointerDown={(e) => {
              pulled.current = e.pointerType !== "mouse" && up !== file.id;
              if (pulled.current) setUp(file.id);
            }}
            // A key's click has no press before it (detail 0).
            onClick={(e) => (up === file.id && !(e.detail && pulled.current) ? onOpen?.(file) : setUp(file.id))}
          >
            <Look file={file} />
          </button>
        ))}
      </div>
      <div className="favorite-files-front">
        <p key={one?.id ?? "all"}>
          <strong>{one?.title ?? title}</strong>
          <span>{one ? one.about : `${files.length} ${files.length === 1 ? "file" : "files"}`}</span>
        </p>
      </div>
    </div>
  );
}
