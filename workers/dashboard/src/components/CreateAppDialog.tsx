import { useEffect, useRef, useState } from "react";
import { formatFileSize } from "@ui-sdk/react/file-input";
import { APP_GLYPHS, EMOJI, ICON_COLORS, IMAGE_SIZE, emojiIcon, glyphIcon, imageIcon, letterIcon, type IconColor } from "../lib/app-icon";
import { MAX_ICON_BYTES } from "../lib/bundle-meta";
import { devIcon, newDevAppId, DEV_ICON } from "../lib/dev-store";
import { AppIcon } from "./AppIcon";
import { Dialog, dialogActions } from "./Dialog";
import { FileInput } from "./FileInput";
import { ImageCropper, cropImage, type ImageCrop } from "./ImageCropper";
import { Tabs } from "./Tabs";
import { appFieldError, sheetLook } from "./looks";

const createAppAnother = "create-app-another focus-visible:[outline:2px_solid_var(--ring)] focus-visible:outline-offset-2 self-start p-0 border-0 [background:none] text-muted-foreground [font-family:inherit] [font-weight:inherit] [font-style:inherit] leading-[inherit] text-ui underline underline-offset-[2px] hover:text-foreground";

/** A name's field in a dialog: a pill, whose edge says when the name is refused. */
export const nameField = "app-field flex-1 min-w-0 flex items-center gap-2 h-9 py-0 px-3.5 border border-border rounded-full bg-background text-muted-foreground cursor-text [transition:border-color_150ms_ease-in-out,box-shadow_150ms_ease-in-out] focus-within:border-focus-line [&.app-field]:data-invalid:border-danger data-invalid:[box-shadow:inset_0_0_0_0.5px_var(--danger)] [&.shaking]:[animation:field-shake_400ms_ease-in-out] [&_svg]:flex-none [&_input]:flex-1 [&_input]:min-w-0 [&_input]:h-full [&_input]:p-0 [&_input]:[border:none] [&_input]:[outline:none] [&_input]:[background:none] [&_input]:text-foreground [&_input]:[font-family:inherit] [&_input]:[font-style:inherit] [&_input]:leading-[inherit] [&.app-field]:[&_input]:text-body [&_input]:font-normal [&_input::placeholder]:text-placeholder [&_input::placeholder]:font-normal motion-reduce:[&.shaking]:[animation:none]!";

export const createAppGrid = "create-app-grid [&>button:focus-visible]:[outline:2px_solid_var(--ring)] [&>button:focus-visible]:outline-offset-2 grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-0.5 max-h-37.5 overflow-y-auto [scrollbar-width:thin] [&>button]:grid [&>button]:place-items-center [&>button]:h-9 [&>button]:p-0 [&>button]:border-0 [&>button]:rounded-md [&>button]:[background:none] [&>button]:text-ink-secondary [&>button]:text-[length:20px] [&>button]:leading-none [&>button:hover]:bg-accent [&&>button[aria-pressed='true']]:bg-selected [&>button[aria-pressed='true']]:text-ink";

type Kind = "glyph" | "emoji" | "svg" | "image";

const KINDS = [
  { value: "glyph", label: "Icon" },
  { value: "emoji", label: "Emoji" },
  { value: "svg", label: "SVG" },
  { value: "image", label: "Image" },
] as const;

/** The colour a glyph or emoji is on until one is picked. */
const SLATE = ICON_COLORS[ICON_COLORS.length - 1];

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

/**
 * Create app (Home's and Dev's Add): a name and an icon. The icon is the name's letter until another is chosen: a glyph
 * or emoji on a colour, an SVG file as it is, or a picture cropped square. A colour alone colours the letter. Any but the
 * plain letter is saved in the app as an SVG file. `onSubmit` makes the app with the id the letter was previewed with.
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
  /** Why pasted SVG code wasn't taken as the icon; any change to the icon clears it. */
  const [iconError, setIconError] = useState<string | null>(null);
  const [kind, setKind] = useState<Kind>("glyph");
  const [glyph, setGlyph] = useState<string | null>(null);
  const [emoji, setEmoji] = useState<string | null>(null);
  const [color, setColor] = useState<IconColor | null>(null);
  const [svg, setSvg] = useState<string | null>(null);
  const [image, setImage] = useState<{ file: File; src: string } | null>(null);
  const [crop, setCrop] = useState<ImageCrop | null>(null);
  const [picture, setPicture] = useState<string>();

  useEffect(() => () => void (image && URL.revokeObjectURL(image.src)), [image]);
  useEffect(() => setIconError(null), [kind, glyph, emoji, color, svg, image]);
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

  // The tab's choice, else the letter: on the picked colour, or the plain one every app without an icon file shows.
  const tint = color ?? ((kind === "glyph" && glyph) || (kind === "emoji" && emoji) ? SLATE : null);
  const icon =
    kind === "glyph" && glyph ? glyphIcon(glyph, tint!)
    : kind === "emoji" && emoji ? emojiIcon(emoji, tint!)
    : kind === "svg" && svg ? svg
    : kind === "image" && picture ? picture
    : color ? letterIcon(name || "A", color)
    : undefined;

  // The design system's TextField: a failed try shakes the field once, turns its edge red and slides the message in
  // under it. The next keystroke clears it.
  const field = useRef<HTMLLabelElement>(null);
  /** A failed submit: it ends busy and puts the message on the name field, so it's for nothing else. */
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
    // Two rows of nine, under the grid's columns. A swatch is the tile it makes: the wash with a dot of the glyph's
    // colour.
    <div className="create-app-colors [&>button:focus-visible]:[outline:2px_solid_var(--ring)] [&>button:focus-visible]:outline-offset-2 grid grid-cols-[repeat(9,1fr)] justify-items-center gap-[10px_0] [&>button]:w-5.5 [&>button]:h-5.5 [&>button]:p-0 [&>button]:border-0 [&>button]:rounded-[50%] [&>button]:[background:radial-gradient(circle,var(--tint)_0_4.5px,var(--wash)_5px)] [&>button]:[box-shadow:inset_0_0_0_1px_color-mix(in_srgb,var(--tint)_25%,transparent)] [&>button[aria-pressed='true']]:[box-shadow:0_0_0_2px_var(--bg),0_0_0_3.5px_var(--tint)]" role="group" aria-label="Colour">
      {ICON_COLORS.map((c) => (
        <button
          key={c.name}
          type="button"
          aria-label={c.name}
          aria-pressed={c === tint}
          style={{ "--wash": c.bg, "--tint": c.ink } as React.CSSProperties}
          onClick={() => setColor(c === color ? null : c)}
        />
      ))}
    </div>
  );

  return (
    <Dialog ref={dialog} className={`${sheetLook} create-app [&_.tabs_[role='tab']]:h-8 [&_.tabs_[role='tab']]:py-0 [&_.tabs_[role='tab']]:px-3.5 [&_[role='tabpanel']:not(:empty)]:flex [&_[role='tabpanel']:not(:empty)]:flex-col [&_[role='tabpanel']:not(:empty)]:gap-3 [&_[role='tabpanel']:not(:empty)]:mt-3`} dismissOnBackdrop onClose={onClose} heading="Create app">
      <form
        // SVG code pasted anywhere in the dialog is the icon.
        onPaste={(e) => {
          const text = e.clipboardData.getData("text/plain").trim();
          if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(text)) return;
          e.preventDefault();
          if (new Blob([text]).size > MAX_ICON_BYTES) return setIconError(`That SVG is larger than ${formatFileSize(MAX_ICON_BYTES)}.`);
          setIconError(null);
          setSvg(text);
          setKind("svg");
        }}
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
        {/* Create app: the icon beside the name, then the kinds of icon and the chosen kind's choices. */}
        <div className="create-app-name [--icon:36px] flex items-center gap-2.5 [&_.icon-tile]:rounded-full">
          <AppIcon key={icon} name={name || "A"} icon={icon && devIcon({ [DEV_ICON]: icon })} appKey={id} />
          {/* Create app and Open by URL: on an error the field shakes once, its edge turns red and the message slides
             in. */}
          <label ref={field} className={nameField} data-invalid={error ? "" : undefined}>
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
          <p id="app-field-error" className={appFieldError} role="alert">
            {error}
          </p>
        )}
        <Tabs label="Icon" items={KINDS} value={kind} onChange={setKind} className="create-app-kinds [.create-app_&]:mt-4">
          {kind === "glyph" && (
            <>
              <div className={createAppGrid} role="group" aria-label="Icon">
                {Object.entries(APP_GLYPHS).map(([label, paths]) => (
                  <button key={label} type="button" aria-label={label} aria-pressed={label === glyph} onClick={() => setGlyph(label === glyph ? null : label)}>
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
              <div className={createAppGrid} role="group" aria-label="Emoji">
                {EMOJI.map((e) => (
                  <button key={e} type="button" aria-pressed={e === emoji} onClick={() => setEmoji(e === emoji ? null : e)}>
                    {e}
                  </button>
                ))}
              </div>
              {colors}
            </>
          )}
          {kind === "svg" &&
            (svg ? (
              <button type="button" className={createAppAnother} onClick={() => setSvg(null)}>
                Choose another SVG
              </button>
            ) : (
              <FileInput
                accept={[".svg", "image/svg+xml"]}
                maxSize={MAX_ICON_BYTES}
                prompt="Drag and drop an SVG here"
                hint="Or paste its code"
                action="Choose an SVG"
                onFile={(file) => void file.text().then(setSvg)}
              />
            ))}
          {kind === "image" &&
            (image ? (
              <>
                <ImageCropper src={image.src} alt={image.file.name} label="App icon" onChange={setCrop} />
                <button
                  type="button"
                  className={createAppAnother}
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
        {iconError && (
          <p className={appFieldError} role="alert">
            {iconError}
          </p>
        )}
        <div className={dialogActions}>
          <button type="button" className="ghost" onClick={() => dialog.current?.close()}>
            Cancel
          </button>
          <button disabled={busy || !name.trim()}>{busy ? "Creating…" : "Create"}</button>
        </div>
      </form>
    </Dialog>
  );
}
