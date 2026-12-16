import { useEffect, useRef, useState } from "react";
import { APP_GLYPHS, EMOJI, ICON_COLORS, IMAGE_SIZE, emojiIcon, glyphIcon, imageIcon } from "../lib/app-icon";
import { MAX_ICON_BYTES } from "../lib/bundle-meta";
import { devIcon, newDevAppId, DEV_ICON } from "../lib/dev-store";
import { AppIcon } from "./AppIcon";
import { Dialog } from "./Dialog";
import { FileInput } from "./FileInput";
import { ImageCropper, cropImage, type ImageCrop } from "./ImageCropper";
import { Tabs } from "./Tabs";

type Kind = "letter" | "glyph" | "emoji" | "image";

const KINDS = [
  { value: "letter", label: "Letter" },
  { value: "glyph", label: "Icon" },
  { value: "emoji", label: "Emoji" },
  { value: "image", label: "Image" },
] as const;

const dataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

/** The crop as an icon file. PNG keeps a logo's see-through edges; a photo too big for an icon that way goes in as JPEG. */
async function cut(file: File, crop: ImageCrop): Promise<string> {
  const draw = async (type: string) =>
    imageIcon(await dataUrl(await cropImage(file, crop, { width: IMAGE_SIZE, height: IMAGE_SIZE, type, quality: 0.85 })));
  const png = await draw("image/png");
  return png.length <= MAX_ICON_BYTES ? png : draw("image/jpeg");
}

/** The first character as people count them: an emoji with its skin tone and joiners is one. */
const first = (text: string) => [...new Intl.Segmenter().segment(text.trim())][0]?.segment ?? "";

/**
 * Create app (Home's and Dev's Add): a name and an icon. The icon is the name's letter, or a glyph or emoji on a
 * colour, or a picture cropped square; any but the letter is saved in the app as an SVG file. `onSubmit` makes the app
 * with the id the letter was previewed with.
 */
export default function CreateAppDialog({ onClose, onSubmit }: {
  onClose: () => void;
  onSubmit: (name: string, app: { id: string; icon?: string }) => Promise<void>;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [id] = useState(newDevAppId);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("letter");
  const [glyph, setGlyph] = useState("home");
  const [emoji, setEmoji] = useState<string>(EMOJI[0]);
  const [color, setColor] = useState<string>(ICON_COLORS[0].value);
  const [image, setImage] = useState<{ file: File; src: string } | null>(null);
  const [crop, setCrop] = useState<ImageCrop | null>(null);
  const [picture, setPicture] = useState<string>();

  useEffect(() => () => void (image && URL.revokeObjectURL(image.src)), [image]);
  // The picture in the tile follows the crop, a moment behind a drag.
  useEffect(() => {
    if (!image || !crop) return setPicture(undefined);
    let stale = false;
    const soon = setTimeout(() => void cut(image.file, crop).then((svg) => stale || setPicture(svg), () => {}), 120);
    return () => {
      stale = true;
      clearTimeout(soon);
    };
  }, [image, crop]);

  const icon = kind === "glyph" ? glyphIcon(glyph, color) : kind === "emoji" ? emojiIcon(emoji, color) : kind === "image" ? picture : undefined;

  // The design system's TextField: a failed try shakes the field once, turns its edge red and slides the message in
  // under it. The next keystroke clears it.
  const field = useRef<HTMLLabelElement>(null);
  const fail = (message: string) => {
    setError(message);
    setBusy(false);
    const el = field.current;
    if (!el) return;
    el.classList.remove("shaking");
    void el.offsetWidth;
    el.classList.add("shaking");
    el.querySelector("input")?.focus();
  };

  const colors = (
    <div className="create-app-colors" role="group" aria-label="Colour">
      {ICON_COLORS.map((c) => (
        <button key={c.value} type="button" aria-label={c.name} aria-pressed={c.value === color} style={{ background: c.value }} onClick={() => setColor(c.value)} />
      ))}
    </div>
  );

  return (
    <Dialog ref={dialog} className="sheet create-app" dismissOnBackdrop onClose={onClose} heading="Create app">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || !name.trim()) return;
          setBusy(true);
          setError(null);
          (async () => onSubmit(name.trim(), { id, icon: kind === "image" && image && crop ? await cut(image.file, crop) : icon }))().then(
            () => dialog.current?.close(),
            (err: unknown) => fail(err instanceof Error ? err.message : String(err)),
          );
        }}
      >
        <div className="create-app-name">
          <AppIcon key={icon} name={name || "A"} icon={icon && devIcon({ [DEV_ICON]: icon })} appKey={id} />
          <label ref={field} className="app-field" data-invalid={error ? "" : undefined}>
            <input
              type="text"
              autoFocus
              aria-label="App name"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "app-field-error" : undefined}
              placeholder="App name"
              value={name}
              readOnly={busy}
              onChange={(e) => {
                setName(e.target.value);
                setError(null);
              }}
              spellCheck={false}
              autoCapitalize="sentences"
              autoComplete="off"
            />
          </label>
        </div>
        {error && (
          <p id="app-field-error" className="app-field-error" role="alert">
            {error}
          </p>
        )}
        <Tabs label="Icon" items={KINDS} value={kind} onChange={setKind} className="create-app-kinds">
          {kind === "glyph" && (
            <>
              <div className="create-app-grid" role="group" aria-label="Icon">
                {Object.entries(APP_GLYPHS).map(([label, paths]) => (
                  <button key={label} type="button" aria-label={label} aria-pressed={label === glyph} onClick={() => setGlyph(label)}>
                    <svg viewBox="0 0 24 24" width={20} height={20} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                      {paths.map((d) => (
                        <path key={d} d={d} />
                      ))}
                    </svg>
                  </button>
                ))}
              </div>
              {colors}
            </>
          )}
          {kind === "emoji" && (
            <>
              <div className="create-app-grid" role="group" aria-label="Emoji">
                {EMOJI.map((e) => (
                  <button key={e} type="button" aria-pressed={e === emoji} onClick={() => setEmoji(e)}>
                    {e}
                  </button>
                ))}
              </div>
              <div className="create-app-row">
                {colors}
                <input
                  className="create-app-emoji"
                  type="text"
                  aria-label="Another emoji"
                  placeholder="Or type one"
                  value={(EMOJI as readonly string[]).includes(emoji) ? "" : emoji}
                  onChange={(e) => setEmoji(first(e.target.value) || EMOJI[0])}
                />
              </div>
            </>
          )}
          {kind === "image" &&
            (image ? (
              <>
                <ImageCropper src={image.src} alt={image.file.name} label="App icon" onChange={setCrop} />
                <button
                  type="button"
                  className="create-app-another"
                  onClick={() => {
                    setImage(null);
                    setCrop(null);
                  }}
                >
                  Choose another image
                </button>
              </>
            ) : (
              <FileInput
                accept="image/*"
                prompt="Drag and drop an image here"
                hint="It is cropped to a square"
                action="Choose an image"
                onFile={(file) => setImage({ file, src: URL.createObjectURL(file) })}
              />
            ))}
        </Tabs>
        <div className="dialog-actions">
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
